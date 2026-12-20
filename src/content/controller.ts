import type { RouterResponse } from '@/background/router';
import { CLOUD_PROVIDERS, LLM_PROVIDERS } from '@/shared/providers';
import { langLabel, normalizeLang } from '@/shared/languages';
import { resolvePlan, type EnginePlan } from '@/shared/plan';
import { buildSource, verifyPlaceholders, type SourceBuild } from '@/shared/placeholders';
import {
  DEFAULT_SETTINGS,
  getSecrets,
  getSettings,
  onSettingsChanged,
  saveSettings,
  type Secrets,
  type Settings,
} from '@/shared/settings';
import { CHAT_SELECTORS, findChatRoot, isRow, parseRow, type ParsedRow } from './chat-adapter';
import {
  createLocalEngine,
  ModelNotReadyError,
  UnsupportedError,
  type LocalEngine,
  type LocalStatus,
} from './engine-local';
import { checkGate, preGate, type GateResult } from './gate';
import { authorOfRow, detectSelfLogin, mentionsLogin, normalizeLogin } from './mentions';
import {
  Pipeline,
  type PipelineJob,
  type PipelineOptions,
  type PipelineResult,
  type Tier,
} from './pipeline';
import {
  applyLine,
  applyPending,
  applyRetry,
  injectChatStyles,
  removeAllInjected,
  removeLine,
  RETRY_CLASS,
  type LineOptions,
} from './render';
import { createInChatUi, type InChatUi, type RefineHandle } from './ui';
import { createVisibilityTracker, type VisibilityTracker } from './visibility';

type RowStatus = 'processing' | 'idle' | 'pending' | 'done' | 'skipped' | 'error' | 'hover';

interface RowResult {
  text: string;
  lang?: string | undefined;
  note?: string | undefined;
  engine?: 'ondevice' | 'cloud' | 'perfect' | undefined;
}

interface RowState {
  signature: string;
  parsed: ParsedRow;
  status: RowStatus;
  generation: number;
  lang: string | null;
  source: SourceBuild | null;
  tier: 'instant' | 'perfect' | null;
  result: RowResult | null;
  line: HTMLElement | null;
  visible: boolean | null;
  unwatch: (() => void) | null;
  hoverTimer: ReturnType<typeof setTimeout> | null;
  /** Hover mode: the pointer is resting on this row (set when the hover delay fires, cleared on pointerout). */
  hovering: boolean;
  counted: boolean;
  /** A perfect-upgrade attempt settled without upgrading; do not queue it again automatically. */
  upgradeSpent: boolean;
}

type TunablePipeline = Partial<
  Pick<
    PipelineOptions,
    | 'maxQueue'
    | 'concurrency'
    | 'maxAttempts'
    | 'baseBackoffMs'
    | 'maxBackoffMs'
    | 'perfectWindowMs'
    | 'perfectBatchSize'
    | 'perfectBatchChars'
    | 'instantBatchSize'
    | 'cacheSize'
  >
>;

export interface ControllerOptions {
  localEngine?: LocalEngine;
  sendMessage?: (message: unknown) => Promise<unknown>;
  readSettings?: () => Promise<Settings>;
  readSecrets?: () => Promise<Secrets>;
  subscribeSettings?: (callback: (settings: Settings) => void) => () => void;
  ui?: InChatUi;
  createUi?: (handlers: { onGesture: () => void }) => InChatUi;
  findChat?: () => { root: Element; scroller: Element | null } | null;
  parse?: (row: Element) => ParsedRow | null;
  visibility?: VisibilityTracker;
  finderIntervalMs?: number;
  hoverDelayMs?: number;
  /** Overridable in tests; defaults to the Web Audio "ding-ding" chime. */
  chime?: () => void;
  pipelineOptions?: TunablePipeline;
  now?: () => number;
}

export interface ControllerStatus {
  foundChat: boolean;
  enabled: boolean;
  stats: { translated: number; skipped: number; errors: number };
  pending: number;
  sourceLang: string | null;
  engineLabel: string;
  local: LocalStatus;
  hasCloudKey: boolean;
  hasLlmKey: boolean;
  /** Login that mention alerts watch for (configured or auto-detected). */
  selfLogin: string | null;
}

export interface ControllerHandle {
  start(): Promise<void>;
  stop(): void;
  tick(): void;
  getStatus(): ControllerStatus;
}

const EMPTY_PLAN: EnginePlan = {
  local: false,
  cloud: false,
  perfectBase: false,
  perfectUpgrade: false,
  none: true,
};

function runtimeApi(): {
  sendMessage?: (message: unknown) => Promise<unknown>;
  onMessage?: {
    addListener: (callback: (message: unknown, sender: unknown, sendResponse: (response: unknown) => void) => boolean | undefined) => void;
    removeListener?: (callback: (message: unknown, sender: unknown, sendResponse: (response: unknown) => void) => boolean | undefined) => void;
  };
} | undefined {
  const g = globalThis as {
    chrome?: { runtime?: ReturnType<typeof runtimeApi> };
    browser?: { runtime?: ReturnType<typeof runtimeApi> };
  };
  return g.chrome?.runtime ?? g.browser?.runtime;
}

function defaultSend(message: unknown): Promise<unknown> {
  const api = runtimeApi();
  if (!api?.sendMessage) return Promise.reject(new Error('Runtime messaging is unavailable'));
  return api.sendMessage(message);
}

export function createController(options: ControllerOptions = {}): ControllerHandle {
  const doc = document;
  const localEngine = options.localEngine ?? createLocalEngine();
  const send = options.sendMessage ?? defaultSend;
  const readSettings = options.readSettings ?? getSettings;
  const readSecrets = options.readSecrets ?? getSecrets;
  const subscribeSettings = options.subscribeSettings ?? onSettingsChanged;
  const findChat = options.findChat ?? findChatRoot;
  const parse = options.parse ?? parseRow;
  const visibility = options.visibility ?? createVisibilityTracker();
  const finderIntervalMs = options.finderIntervalMs ?? 1000;
  const hoverDelayMs = options.hoverDelayMs ?? 150;
  const now = options.now ?? (() => Date.now());
  const ui = options.ui ?? (options.createUi ?? createInChatUi)({ onGesture: () => localEngine.gesture() });

  let settings: Settings = { ...DEFAULT_SETTINGS, enabled: false };
  let secrets: Secrets = {};
  let plan: EnginePlan = EMPTY_PLAN;

  let started = false;
  let chatRoot: Element | null = null;
  let observer: MutationObserver | null = null;
  let finderTimer: ReturnType<typeof setInterval> | null = null;
  let unsubscribeSettings: (() => void) | null = null;
  let offLocal: (() => void) | null = null;
  let messageHandler:
    | ((message: unknown, sender: unknown, sendResponse: (response: unknown) => void) => boolean | undefined)
    | null = null;

  let generation = 0;
  let rows = new WeakMap<Element, RowState>();
  let recent: string[] = [];
  let lastChannelPath = channelPath();
  const stats = { translated: 0, skipped: 0, errors: 0 };
  let lastLang: string | null = null;
  let localOk = false;
  let setupNoticeShown = false;
  let lastLocalStatus: LocalStatus = localEngine.status();
  const failureToasts = new Map<string, number>();

  // ---- Mentions -----------------------------------------------------------------
  let detectedLogin: string | null = null;
  let unreadMentions = 0;
  let titleBeforeBadge: string | null = null;
  let audioCtx: AudioContext | null = null;
  let chimePending = false;
  const chime = options.chime ?? playChime;

  let pendingRows = new Set<Element>();
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  let refineSeq = 0;
  let activeRefineToken = 0;
  /** Visible rows whose queued job was evicted by a full queue; retried as soon as a slot frees. */
  const deferredRows = new Set<Element>();
  /** Rows that currently hold translation state; emptied means the chat message list was replaced. */
  const liveRows = new Set<Element>();

  // ---- Engine plan ---------------------------------------------------------

  function hasLlmKey(): boolean {
    return !!secrets.llmKey || LLM_PROVIDERS[settings.llmProvider]?.keyless === true;
  }

  function computePlan(): EnginePlan {
    return resolvePlan({
      engine: settings.engine,
      perfectAuto: settings.perfectAuto,
      hasCloud: !!secrets.cloudKey && !!settings.cloudProvider,
      hasLlm: hasLlmKey(),
      localSupported: localOk,
    });
  }

  /** The Translator API can exist while every language pair is still unavailable. */
  async function probeLocal(): Promise<boolean> {
    try {
      return await localEngine.available();
    } catch {
      return false;
    }
  }

  function engineLabel(): string {
    if (plan.none) return 'No engine';
    const parts: string[] = [];
    if (plan.local) parts.push('On-device');
    if (plan.cloud) parts.push(CLOUD_PROVIDERS[settings.cloudProvider ?? 'deepl']?.label ?? 'Cloud');
    if (plan.perfectBase) parts.push('Perfect AI');
    if (plan.perfectUpgrade) parts.push('✦ AI upgrade');
    return parts.join(' + ');
  }

  async function detectText(text: string): Promise<{ lang: string; confidence: number } | null> {
    try {
      const local = await localEngine.detect(text);
      if (local) return local;
    } catch {
      // fall through to the browser detector
    }
    try {
      type Detection = { languages?: Array<{ language?: string; percentage?: number }>; isReliable?: boolean };
      const g = globalThis as {
        chrome?: { i18n?: { detectLanguage?: (value: string) => Promise<Detection> } };
        browser?: { i18n?: { detectLanguage?: (value: string) => Promise<Detection> } };
      };
      const i18n = g.chrome?.i18n ?? g.browser?.i18n;
      if (typeof i18n?.detectLanguage === 'function') {
        const words = text.split(/\s+/).filter(Boolean).length;
        if (words >= 4 && text.length >= 20) {
          const result = await i18n.detectLanguage(text);
          const top = result?.languages?.[0];
          // Short chat lines come back wildly unreliable ("Full arm sleeve" -> Norwegian): trust it only when sure.
          if (result?.isReliable === true && top?.language && top.language !== 'und') {
            return { lang: top.language, confidence: Number(top.percentage ?? 0) / 100 };
          }
        }
      }
    } catch {
      // detection is best-effort
    }
    return null;
  }

  // ---- Status for the popup ------------------------------------------------

  function getStatus(): ControllerStatus {
    return {
      foundChat: !!chatRoot && chatRoot.isConnected,
      enabled: settings.enabled,
      stats: { ...stats },
      pending: pipeline.pendingCount(),
      sourceLang: lastLang,
      engineLabel: engineLabel(),
      local: { ...localEngine.status(), supported: localOk },
      hasCloudKey: !!secrets.cloudKey,
      hasLlmKey: hasLlmKey(),
      selfLogin: normalizeLogin(settings.twitchLogin) || detectedLogin,
    };
  }

  function registerStatusHandler(): void {
    const runtime = runtimeApi();
    if (!runtime?.onMessage?.addListener) return;
    const handler = (message: unknown, _sender: unknown, sendResponse: (response: unknown) => void) => {
      const type = (message as { type?: string } | null)?.type;
      if (type === 'cxe:status') {
        sendResponse(getStatus());
        return true;
      }
      if (type === 'cxe:clearCache') {
        pipeline.clearCache();
        sendResponse({ ok: true });
        return true;
      }
      return undefined;
    };
    messageHandler = handler;
    runtime.onMessage.addListener(handler);
  }

  // ---- Chat discovery & observation ---------------------------------------

  function tick(): void {
    if (!started || !settings.enabled) return;
    syncChannelPath();
    const found = findChat();
    if (!found) {
      if (chatRoot) detachChat();
      return;
    }
    if (found.root === chatRoot && chatRoot?.isConnected) return;
    attachChat(found.root);
  }

  function attachChat(root: Element): void {
    detachChat();
    chatRoot = root;
    observer = new MutationObserver(handleMutations);
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    pruneRowsOutsideRoot();
    scanRows();
  }

  function detachChat(): void {
    observer?.disconnect();
    observer = null;
    chatRoot = null;
    pendingRows.clear();
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    // Re-attaching restarts chat work here: forget the old context, stop watching old rows (the
    // next scan re-arms the ones that survive) and cancel their queued work.
    recent = [];
    visibility.reset();
    for (const row of liveRows) {
      const state = rows.get(row);
      if (state) state.unwatch = null;
    }
    pipeline.drop(() => true);
    deferredRows.clear();
    pruneDetachedRows();
  }

  function dropRowState(row: Element): void {
    const state = rows.get(row);
    if (state) cleanupRow(row, state);
    else liveRows.delete(row);
  }

  function pruneDetachedRows(): void {
    for (const row of Array.from(liveRows)) {
      if (!row.isConnected) dropRowState(row);
    }
  }

  function pruneRowsOutsideRoot(): void {
    if (!chatRoot) return;
    for (const row of Array.from(liveRows)) {
      if (!chatRoot.contains(row)) dropRowState(row);
    }
  }

  function scanRows(): void {
    if (!chatRoot) return;
    for (const row of Array.from(chatRoot.querySelectorAll(CHAT_SELECTORS.row))) {
      void processRow(row);
    }
  }

  function scheduleRow(row: Element): void {
    if (!row.isConnected) return;
    pendingRows.add(row);
    if (flushTimer !== null) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      const batch = [...pendingRows];
      pendingRows.clear();
      for (const pending of batch) void processRow(pending);
    }, 0);
  }

  function handleMutations(mutations: MutationRecord[]): void {
    for (const mutation of mutations) {
      if (mutation.type === 'childList') {
        for (const node of Array.from(mutation.addedNodes)) {
          if (node.nodeType !== 1) continue;
          const added = node as Element;
          if (isRow(added)) scheduleRow(added);
          else if (typeof added.querySelectorAll === 'function') {
            for (const row of Array.from(added.querySelectorAll(CHAT_SELECTORS.row))) scheduleRow(row);
          }
        }
        for (const node of Array.from(mutation.removedNodes)) {
          if (node.nodeType !== 1) continue;
          const removed = node as Element;
          if (isRow(removed)) removeDetachedRow(removed);
          else if (typeof removed.querySelectorAll === 'function') {
            for (const row of Array.from(removed.querySelectorAll(CHAT_SELECTORS.row))) removeDetachedRow(row);
          }
        }
      }
      const target = mutation.target;
      const asElement = target.nodeType === 1 ? (target as Element) : (target as Node).parentElement;
      const row =
        asElement && typeof asElement.closest === 'function' ? asElement.closest(CHAT_SELECTORS.row) : null;
      if (row) scheduleRow(row as Element);
    }
  }

  function removeDetachedRow(row: Element): void {
    const state = rows.get(row);
    if (state) cleanupRow(row, state);
  }

  function cleanupRow(row: Element, state: RowState): void {
    if (state.hoverTimer !== null) {
      clearTimeout(state.hoverTimer);
      state.hoverTimer = null;
    }
    state.unwatch?.();
    state.unwatch = null;
    pipeline.drop((job) => job.row === row);
    removeLine(row);
    rows.delete(row);
    liveRows.delete(row);
    deferredRows.delete(row);
  }

  // ---- Per-row state machine ----------------------------------------------

  function lineOptions(state: RowState): LineOptions {
    const tier: 'instant' | 'perfect' =
      state.tier ?? (state.result?.engine === 'perfect' ? 'perfect' : 'instant');
    return {
      mode: settings.displayMode,
      tier,
      engine: state.result?.engine,
      sourceLang: state.result?.lang ?? state.lang ?? null,
      textScale: settings.textScale,
      reduceMotion: settings.reduceMotion,
    };
  }

  function channelPath(): string {
    try {
      return doc.location?.pathname ?? '';
    } catch {
      return '';
    }
  }

  /** Forgets the AI context when the SPA moved to another channel (URL change). */
  function syncChannelPath(): void {
    const path = channelPath();
    if (path === lastChannelPath) return;
    lastChannelPath = path;
    recent = [];
  }

  function pushRecent(text: string): void {
    syncChannelPath();
    const trimmed = text.trim();
    if (!trimmed) return;
    if (recent[recent.length - 1] === trimmed) return;
    recent.push(trimmed);
    if (recent.length > 6) recent.shift();
  }

  function recentContext(): string[] {
    syncChannelPath();
    return recent.slice(-6);
  }

  async function processRow(row: Element): Promise<void> {
    if (!started) return;
    const existing = rows.get(row);
    if (!row.isConnected) {
      if (existing) cleanupRow(row, existing);
      return;
    }
    const parsed = parse(row);
    if (!parsed) {
      if (existing) cleanupRow(row, existing);
      return;
    }

    if (existing && existing.generation === generation && existing.signature === parsed.signature) {
      existing.parsed = parsed;
      if (existing.status === 'done' && existing.source && existing.result) {
        const lineOk = !!existing.line && existing.line.isConnected && row.contains(existing.line);
        if (!lineOk) {
          existing.line = applyLine(row, parsed, existing.result.text, lineOptions(existing));
        }
      }
      rewatchRow(row, existing);
      return;
    }

    if (existing) cleanupRow(row, existing);
    if (!settings.enabled) return;

    maybeAlertMention(row, parsed);

    const state: RowState = {
      signature: parsed.signature,
      parsed,
      status: 'processing',
      generation,
      lang: null,
      source: null,
      tier: null,
      result: null,
      line: null,
      visible: null,
      unwatch: null,
      hoverTimer: null,
      hovering: false,
      counted: false,
      upgradeSpent: false,
    };
    rows.set(row, state);
    liveRows.add(row);

    const pre = preGate(parsed, settings);
    if (!pre.ok) {
      state.status = 'skipped';
      stats.skipped += 1;
      return;
    }

    if (plan.none) {
      state.status = 'skipped';
      if (!setupNoticeShown) {
        setupNoticeShown = true;
        ui.toast({
          kind: 'warn',
          text: 'Add a translation engine to translate chat — open Chat English options',
          actionLabel: 'Open options',
          sticky: true,
          onAction: () => {
            void send({ type: 'cxe:openOptions' });
          },
        });
      }
      return;
    }

    const allowUnknown = plan.cloud || plan.perfectBase || plan.perfectUpgrade;
    let gate: GateResult;
    try {
      gate = await checkGate(parsed, settings, detectText, { allowUnknown });
    } catch {
      gate = { ok: false, reason: 'unknown' };
    }
    if (rows.get(row) !== state || !row.isConnected || state.generation !== generation) return;
    if (!gate.ok) {
      state.status = 'skipped';
      stats.skipped += 1;
      return;
    }

    state.lang = gate.lang;
    if (gate.lang) lastLang = gate.lang;
    state.source = buildSource(parsed.parts);
    state.status = settings.displayMode === 'hover' ? 'hover' : 'idle';
    state.visible = visibility.visible(row);
    state.unwatch = visibility.watch(row, (visible) => onRowVisibility(row, visible));

    if (state.status === 'idle' && state.visible === true) enqueueRow(row, state);
  }

  function onRowVisibility(row: Element, visible: boolean): void {
    const state = rows.get(row);
    if (!state) return;
    const was = state.visible;
    state.visible = visible;
    if (!visible) {
      pipeline.drop((job) => job.row === row);
      if (state.status === 'pending') state.status = settings.displayMode === 'hover' ? 'hover' : 'idle';
      return;
    }
    if (was !== true && settings.enabled) resumeRow(row, state);
  }

  /** Re-attaches a row's visibility watcher after a re-attach and queues whatever work it still wants. */
  function rewatchRow(row: Element, state: RowState): void {
    if (state.unwatch || !state.source || state.generation !== generation) return;
    state.visible = visibility.visible(row);
    state.unwatch = visibility.watch(row, (visible) => onRowVisibility(row, visible));
    resumeRow(row, state);
    // A re-attach dropped every queued job, including the upgrade of a row whose instant job is
    // still in flight; queue that upgrade again unless one is already running.
    if (
      state.status === 'pending' &&
      plan.perfectUpgrade &&
      state.tier !== 'perfect' &&
      !pipeline.has(state.signature, 'perfect')
    ) {
      pipeline.enqueue({ ...jobBase(row, state), tier: 'perfect' });
    }
  }

  /**
   * Queues the work a visible row is still waiting for: its first translation, a hover-mode
   * translation while the pointer rests on it, or the automatic AI upgrade of a done instant row.
   */
  function resumeRow(row: Element, state: RowState): void {
    if (!settings.enabled || state.generation !== generation || state.visible !== true) return;
    if (state.status === 'pending' || state.status === 'processing') return;
    if (!wantsTranslation(state)) return;
    if (state.status === 'done') enqueueUpgrade(row, state);
    else enqueueRow(row, state);
  }

  function enqueueRow(row: Element, state: RowState): void {
    if (!state.source) return;
    if (state.status === 'pending' || state.status === 'done' || state.status === 'processing') return;

    state.status = 'pending';
    deferredRows.delete(row);

    const base = jobBase(row, state);

    if (plan.perfectBase) {
      state.line = applyPending(row, state.parsed, lineOptions(state));
      pipeline.enqueue({ ...base, tier: 'perfect' });
      return;
    }
    if (plan.local || plan.cloud) pipeline.enqueue({ ...base, tier: 'instant' });
    if (plan.perfectUpgrade) pipeline.enqueue({ ...base, tier: 'perfect' });
  }

  function jobBase(row: Element, state: RowState): Omit<PipelineJob, 'tier'> {
    return {
      id: state.signature,
      signature: state.signature,
      text: state.source?.source ?? '',
      lang: state.lang,
      row,
      isVisible: () => rows.get(row) === state && state.visible === true,
    };
  }

  /** Queues only the Perfect-AI upgrade for a row that already shows its instant line. */
  function enqueueUpgrade(row: Element, state: RowState): void {
    if (!plan.perfectUpgrade || !state.source) return;
    if (state.upgradeSpent) return;
    if (state.status === 'pending' || state.status === 'processing') return;
    pipeline.enqueue({ ...jobBase(row, state), tier: 'perfect' });
  }

  function notifyFailure(code: string, message: string): void {
    const stamp = now();
    const previous = failureToasts.get(code) ?? 0;
    if (stamp - previous < 20_000) return;
    failureToasts.set(code, stamp);

    if (code === 'config' || code === 'auth' || code === 'bad-request') {
      const detail = message ? ` (${message.slice(0, 80)})` : '';
      ui.toast({
        kind: 'error',
        text: `Translation engine needs attention${detail} — open options`,
        actionLabel: 'Open options',
        sticky: true,
        onAction: () => {
          void send({ type: 'cxe:openOptions' });
        },
      });
    } else if (code === 'rate-limit') {
      ui.toast({ kind: 'warn', text: 'Translation is rate-limited — catching up shortly' });
    } else if (code === 'invalid-output') {
      ui.toast({ kind: 'warn', text: 'The AI garbled an emote, mention or link — answer rejected' });
    } else {
      ui.toast({ kind: 'warn', text: 'Translation hiccup — tap ✦ to try again' });
    }
  }

  // ---- Mention alerts ------------------------------------------------------

  function ensureAudio(): AudioContext | null {
    if (audioCtx) return audioCtx;
    const w = window as unknown as {
      AudioContext?: new () => AudioContext;
      webkitAudioContext?: new () => AudioContext;
    };
    const Ctor = w.AudioContext ?? w.webkitAudioContext;
    if (!Ctor) return null;
    try {
      audioCtx = new Ctor();
    } catch {
      audioCtx = null;
    }
    return audioCtx;
  }

  /** Soft two-note "ding-ding" (E6 → A6), synthesised — no asset, no network. */
  function playChime(): void {
    const ctx = ensureAudio();
    if (!ctx) return;
    if (ctx.state !== 'running') {
      chimePending = true;
      void ctx.resume().catch(() => {});
      return;
    }
    const now = ctx.currentTime;
    const ding = (freq: number, at: number, dur: number, peak: number): void => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(peak, at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(at);
      osc.stop(at + dur + 0.03);
    };
    ding(1318.51, now, 0.42, 0.07);
    ding(1760.0, now + 0.13, 0.55, 0.06);
  }

  function unlockAudio(): void {
    const ctx = ensureAudio();
    if (!ctx) return;
    if (ctx.state === 'running') {
      if (chimePending) {
        chimePending = false;
        chime();
      }
      return;
    }
    void ctx
      .resume()
      .then(() => {
        if (chimePending) {
          chimePending = false;
          chime();
        }
      })
      .catch(() => {});
  }

  function resolveSelfLogin(): string | null {
    const configured = normalizeLogin(settings.twitchLogin).replace(/[^a-z0-9_]/g, '');
    if (configured) return configured;
    if (detectedLogin) return detectedLogin;
    try {
      const found = detectSelfLogin(document);
      if (!found) return null;
      detectedLogin = found;
      if (!settings.twitchLogin) {
        settings = { ...settings, twitchLogin: found };
        void saveSettings({ twitchLogin: found }).catch(() => {});
      }
      return found;
    } catch {
      return null;
    }
  }

  function settingsKeyExceptLogin(value: Settings): string {
    return JSON.stringify({ ...value, twitchLogin: '' });
  }

  function flashMentionRow(row: Element): void {
    row.classList.add('cxe-row-mention');
    setTimeout(() => row.classList.remove('cxe-row-mention'), 1900);
  }

  function clearTitleBadge(): void {
    unreadMentions = 0;
    if (titleBeforeBadge !== null) {
      document.title = titleBeforeBadge;
      titleBeforeBadge = null;
    }
  }

  function onTitleFocus(): void {
    if (unreadMentions > 0) clearTitleBadge();
  }

  function onVisibilityChange(): void {
    if (!document.hidden) onTitleFocus();
  }

  function maybeAlertMention(row: Element, parsed: ParsedRow): void {
    if (!settings.enabled || !settings.mentionAlerts) return;
    const login = resolveSelfLogin();
    if (!login || !mentionsLogin(parsed, login)) return;
    const author = authorOfRow(row);
    if (author && author === login) return;

    if (settings.mentionSound) chime();

    if (!settings.mentionVisual) return;

    flashMentionRow(row);
    const flat = parsed.text.replace(/\s+/g, ' ').trim();
    const preview = flat.length > 64 ? `${flat.slice(0, 64)}…` : flat;
    ui.toast({
      kind: 'mention',
      text: `${author ? `@${author}` : 'Someone'} mentioned you: “${preview}”`,
      actionLabel: 'Show',
      onAction: () => {
        flashMentionRow(row);
        if (typeof row.scrollIntoView === 'function') {
          row.scrollIntoView({ block: 'center', behavior: settings.reduceMotion ? 'auto' : 'smooth' });
        }
      },
    });
    if (document.hidden || !document.hasFocus()) {
      unreadMentions += 1;
      if (titleBeforeBadge === null) titleBeforeBadge = document.title;
      document.title = `(${unreadMentions}) ${titleBeforeBadge}`;
    }
  }

  function clearPendingLine(row: Element, state: RowState): void {
    if (state.line && state.line.dataset.tier === 'pending') {
      removeLine(row);
      state.line = null;
    }
  }

  /** True when the row still wants translation work after one of its jobs was dropped. */
  function wantsTranslation(state: RowState): boolean {
    if (settings.displayMode === 'hover') return state.status === 'hover' && state.hovering;
    if (state.status === 'idle') return true;
    // A finished instant line still wants its in-place AI upgrade when Perfect English is auto.
    return state.status === 'done' && state.tier === 'instant' && plan.perfectUpgrade && !state.upgradeSpent;
  }

  /** Settles a row whose pending job was dropped (left the viewport, or evicted by a full queue). */
  function settleDropped(row: Element, state: RowState): void {
    if (state.status === 'pending') {
      state.status = settings.displayMode === 'hover' ? 'hover' : 'idle';
    }
    clearPendingLine(row, state);
    if (state.visible === true && wantsTranslation(state)) deferredRows.add(row);
  }

  /** Visible rows evicted by a saturated queue get their translation as soon as a slot frees. */
  function flushDeferred(): void {
    if (deferredRows.size === 0) return;
    for (const row of Array.from(deferredRows)) {
      deferredRows.delete(row);
      const state = rows.get(row);
      if (!state || !row.isConnected || state.visible !== true || !settings.enabled) continue;
      if (!wantsTranslation(state)) continue;
      if (state.status === 'done') enqueueUpgrade(row, state);
      else enqueueRow(row, state);
    }
  }

  function retryRow(row: Element): void {
    const state = rows.get(row);
    if (!state || !row.isConnected || state.status !== 'error' || !state.source) return;
    state.status = 'idle';
    state.tier = null;
    state.result = null;
    state.upgradeSpent = false;
    removeLine(row);
    state.line = null;
    enqueueRow(row, state);
  }

  function onPipelineResult(job: PipelineJob, result: PipelineResult): void {
    const row = job.row;
    if (!row) return;
    const state = rows.get(row);
    if (!state || state.signature !== job.signature || state.generation !== generation) return;
    if (!row.isConnected) {
      cleanupRow(row, state);
      return;
    }

    if (!result.ok) {
      const error = result.error ?? { code: 'error', message: 'Translation failed' };
      if (error.code === 'dropped') {
        settleDropped(row, state);
        if (pipeline.idle()) flushDeferred();
        return;
      }
      // A perfect upgrade that fails while the row's instant job is still in flight must not put
      // the row into an error state: the instant result is still coming, and the upgrade is queued
      // again once it lands.
      if (job.tier === 'perfect' && state.tier === null && pipeline.has(state.signature, 'instant')) {
        return;
      }
      if (job.tier === 'perfect' && state.tier === 'instant' && state.line) {
        // The instant line stays; the viewer still gets a toast explaining why the AI upgrade
        // failed, and the row stops asking for a fresh attempt until settings change.
        state.upgradeSpent = true;
        notifyFailure(error.code, error.message);
        flushDeferred();
        return;
      }
      state.status = 'error';
      stats.errors += 1;
      state.line = applyRetry(row, state.parsed, lineOptions(state));
      notifyFailure(error.code, error.message);
      flushDeferred();
      return;
    }

    const text = result.text ?? '';
    if (!text.trim()) {
      state.status = 'error';
      stats.errors += 1;
      state.line = applyRetry(row, state.parsed, lineOptions(state));
      flushDeferred();
      return;
    }

    // The model (or an NMT engine) reports messages that are already English by echoing them back,
    // usually with lang "en". An echo is not a translation — never draw a duplicate line for it.
    const normalize = (value: string) => value.replace(/\s+/g, ' ').trim().toLowerCase();
    const alreadyEnglish = normalizeLang(result.lang ?? '') === 'en';
    const unchanged = normalize(text) === normalize(job.text);
    if (alreadyEnglish || unchanged) {
      if (job.tier === 'perfect' && state.tier === 'instant' && state.line) {
        state.upgradeSpent = true;
        flushDeferred();
        return; // keep the instant line
      }
      state.status = 'skipped';
      clearPendingLine(row, state);
      if (!state.counted) {
        state.counted = true;
        stats.skipped += 1;
      }
      flushDeferred();
      return;
    }

    if (job.tier === 'instant') {
      if (state.tier === 'perfect') {
        flushDeferred();
        return;
      }
      state.tier = 'instant';
    } else {
      state.tier = 'perfect';
    }

    state.result = {
      text,
      lang: result.lang ?? state.lang ?? undefined,
      note: result.note,
      engine: result.engine,
    };
    state.status = 'done';
    state.line = applyLine(row, state.parsed, text, lineOptions(state));
    if (state.result.lang) lastLang = state.result.lang;
    if (!state.counted) {
      state.counted = true;
      stats.translated += 1;
      pushRecent(job.text);
    }
    // The instant line landed after its upgrade job was lost (failed mid-race or dropped): queue
    // the automatic upgrade again now that the row is settled, unless one is already running.
    if (
      job.tier === 'instant' &&
      state.tier === 'instant' &&
      plan.perfectUpgrade &&
      !state.upgradeSpent &&
      state.visible === true &&
      settings.enabled &&
      !pipeline.has(state.signature, 'perfect')
    ) {
      enqueueUpgrade(row, state);
    }
    flushDeferred();
  }

  // ---- On-device model status ---------------------------------------------

  function onLocalStatus(status: LocalStatus): void {
    const previous = lastLocalStatus;
    lastLocalStatus = status;

    if (status.needsGesture) {
      const target =
        status.needsGesture === 'detector'
          ? 'on-device language detection'
          : `${langLabel(status.needsGesture)} → English`;
      ui.toast({
        kind: 'warn',
        text: `Click to enable ${target} — one-time model download`,
        actionLabel: 'Enable',
        sticky: true,
      });
      return;
    }

    if (status.downloading) {
      const slot = status.slots.find((entry) => entry.state === 'creating' && entry.progress !== null);
      const percent = Math.round((slot?.progress ?? 0) * 100);
      ui.toast({ kind: 'info', text: `Downloading on-device model… ${percent}%`, sticky: true });
      return;
    }

    if (previous.needsGesture || previous.downloading) ui.dismissToast();

    const readyKey = status.slots.map((slot) => `${slot.key}:${slot.state}`).join(',');
    const previousKey = previous.slots.map((slot) => `${slot.key}:${slot.state}`).join(',');
    if (readyKey !== previousKey && status.slots.some((slot) => slot.state === 'ready') && settings.enabled) {
      pipeline.resume();
    }
  }

  // ---- Refine popover ------------------------------------------------------

  function openRefineFor(line: HTMLElement): void {
    const row = line.closest(CHAT_SELECTORS.row) as Element | null;
    if (!row) return;
    const state = rows.get(row);
    if (!state || !state.source) return;

    const source = state.source.source;
    const token = (refineSeq += 1);
    activeRefineToken = token;

    let handle: RefineHandle;
    handle = ui.openRefine(line, {
      source,
      lang: state.lang,
      onRetry: () => {
        if (activeRefineToken === token) void runRefine(handle, source, token);
      },
      onUse: (text) => {
        if (activeRefineToken === token) applyRefined(row, state, text);
      },
    });
    void runRefine(handle, source, token);
  }

  async function runRefine(handle: RefineHandle, source: string, token: number): Promise<void> {
    handle.setState({ status: 'loading' });
    let response: RouterResponse | undefined;
    try {
      response = (await send({
        type: 'cxe:llm.refine',
        text: source,
        context: settings.perfectContext ? recentContext() : [],
      })) as RouterResponse | undefined;
    } catch {
      if (activeRefineToken === token) {
        handle.setState({ status: 'error', error: 'Could not reach the AI service' });
      }
      return;
    }
    if (activeRefineToken !== token) return;
    if (response?.ok && typeof response.en === 'string') {
      if (!verifyPlaceholders(source, response.en)) {
        // Never offer a refinement that drops or invents emotes, mentions or links.
        handle.setState({
          status: 'error',
          error: 'The AI garbled an emote, mention or link — try again',
          code: 'invalid-output',
        });
        return;
      }
      handle.setState({ status: 'ready', text: response.en, lang: response.lang, note: response.note });
    } else {
      handle.setState({
        status: 'error',
        error: response?.error?.message ?? 'Could not refine this message',
        code: response?.error?.code,
      });
    }
  }

  function applyRefined(row: Element, state: RowState, text: string): void {
    const current = rows.get(row);
    if (!current || current !== state || !row.isConnected || !state.source) return;
    state.tier = 'perfect';
    state.result = {
      text,
      lang: state.result?.lang ?? state.lang ?? undefined,
      engine: 'perfect',
    };
    state.status = 'done';
    state.line = applyLine(row, state.parsed, text, lineOptions(state));
    if (!state.counted) {
      state.counted = true;
      stats.translated += 1;
    }
  }

  // ---- Engine runners ------------------------------------------------------

  function failAll(
    jobs: PipelineJob[],
    code: string,
    message: string,
    fatal: boolean,
    retryAfterMs?: number,
  ): PipelineResult[] {
    return jobs.map((job) => ({
      id: job.id,
      ok: false,
      error: { code, message, fatal, retryAfterMs },
    }));
  }

  async function runPerfect(jobs: PipelineJob[]): Promise<PipelineResult[]> {
    let response: RouterResponse | undefined;
    try {
      response = (await send({
        type: 'cxe:llm.batch',
        items: jobs.map((job) => ({ id: job.id, text: job.text })),
        context: settings.perfectContext ? recentContext() : [],
      })) as RouterResponse | undefined;
    } catch {
      return failAll(jobs, 'network', 'Could not reach the AI service', false);
    }

    if (!response?.ok || !Array.isArray(response.results)) {
      const error = response?.error ?? {
        code: 'server',
        message: 'The AI service returned no response',
        fatal: false,
      };
      return failAll(jobs, error.code, error.message, error.fatal, error.retryAfterMs);
    }

    const byId = new Map(response.results.map((result) => [result.id, result]));
    return jobs.map((job) => {
      const result = byId.get(job.id);
      if (!result) {
        return {
          id: job.id,
          ok: false,
          error: { code: 'server', message: 'Missing AI result', fatal: false },
        } satisfies PipelineResult;
      }
      if (result.ok) {
        const translated = result.text ?? '';
        if (!verifyPlaceholders(job.text, translated)) {
          return {
            id: job.id,
            ok: false,
            error: {
              code: 'invalid-output',
              message: 'The AI changed an emote, mention or link in the message',
              fatal: true,
            },
          } satisfies PipelineResult;
        }
        return {
          id: job.id,
          ok: true,
          text: translated,
          lang: result.lang,
          note: result.note,
          engine: 'perfect',
        } satisfies PipelineResult;
      }
      return {
        id: job.id,
        ok: false,
        error: result.error ?? { code: 'invalid-output', message: 'AI response was invalid', fatal: true },
      } satisfies PipelineResult;
    });
  }

  async function runInstant(jobs: PipelineJob[]): Promise<PipelineResult[]> {
    const results = new Map<string, PipelineResult>();
    let remaining = [...jobs];
    const localErrors = new Map<string, string>();

    if (plan.local) {
      const next: PipelineJob[] = [];
      for (const job of remaining) {
        if (!job.lang) {
          next.push(job);
          continue;
        }
        try {
          const out = await localEngine.translate(job.text, job.lang);
          results.set(job.id, {
            id: job.id,
            ok: true,
            text: out.text,
            lang: out.lang,
            engine: 'ondevice',
          });
        } catch (error) {
          if (error instanceof ModelNotReadyError) {
            results.set(job.id, {
              id: job.id,
              ok: false,
              error: { code: 'model-not-ready', message: error.message },
            });
          } else if (error instanceof UnsupportedError) {
            next.push(job);
          } else {
            localErrors.set(job.id, error instanceof Error ? error.message : String(error));
            next.push(job);
          }
        }
      }
      remaining = next;
    }

    if (remaining.length > 0 && plan.cloud) {
      let response: RouterResponse | undefined;
      try {
        response = (await send({
          type: 'cxe:cloud.translate',
          items: remaining.map((job) => ({ id: job.id, text: job.text })),
        })) as RouterResponse | undefined;
      } catch {
        for (const job of remaining) {
          results.set(job.id, {
            id: job.id,
            ok: false,
            error: { code: 'network', message: 'Could not reach the translation service', fatal: false },
          });
        }
        remaining = [];
      }

      if (response) {
        if (response.ok && Array.isArray(response.results)) {
          for (const result of response.results) {
            results.set(result.id, {
              id: result.id,
              ok: result.ok,
              text: result.text,
              lang: result.lang,
              engine: 'cloud',
              error: result.error,
            });
          }
          for (const job of remaining) {
            if (!results.has(job.id)) {
              results.set(job.id, {
                id: job.id,
                ok: false,
                error: { code: 'server', message: 'Missing translation result', fatal: false },
              });
            }
          }
        } else {
          const error = response.error ?? {
            code: 'server',
            message: 'The translation service returned no response',
            fatal: false,
          };
          for (const job of remaining) {
            results.set(job.id, {
              id: job.id,
              ok: false,
              error: {
                code: error.code,
                message: error.message,
                fatal: error.fatal,
                retryAfterMs: error.retryAfterMs,
              },
            });
          }
        }
        remaining = [];
      }
    }

    for (const job of remaining) {
      const localMessage = localErrors.get(job.id);
      if (plan.local && localMessage) {
        results.set(job.id, {
          id: job.id,
          ok: false,
          error: { code: 'server', message: localMessage, fatal: false },
        });
      } else if (plan.local) {
        results.set(job.id, {
          id: job.id,
          ok: false,
          error: {
            code: 'unsupported',
            message: 'On-device translation does not support this language',
            fatal: true,
          },
        });
      } else {
        results.set(job.id, {
          id: job.id,
          ok: false,
          error: { code: 'config', message: 'No translation engine is configured', fatal: true },
        });
      }
    }

    return jobs.map((job) => {
      return (
        results.get(job.id) ?? {
          id: job.id,
          ok: false,
          error: { code: 'internal', message: 'No result', fatal: false },
        }
      );
    });
  }

  async function runTasks(tier: Tier, jobs: PipelineJob[]): Promise<PipelineResult[]> {
    if (tier === 'perfect') return runPerfect(jobs);
    return runInstant(jobs);
  }

  // ---- Document events -----------------------------------------------------

  function onPointerDown(): void {
    if (!settings.enabled) return;
    localEngine.gesture();
    unlockAudio();
  }

  function onPointerKeyDown(): void {
    if (!settings.enabled) return;
    localEngine.gesture();
    unlockAudio();
  }

  function onPointerOver(event: Event): void {
    const target = event.target as Element | null;
    if (!target || typeof target.closest !== 'function') return;
    const row = target.closest(CHAT_SELECTORS.row) as Element | null;
    if (!row) return;
    const state = rows.get(row);
    if (!state) return;

    if (settings.displayMode === 'hover' && state.status === 'hover' && state.hoverTimer === null) {
      state.hoverTimer = setTimeout(() => {
        const current = rows.get(row);
        if (!current) return;
        current.hoverTimer = null;
        if (current.status !== 'hover' || !row.isConnected) return;
        current.visible = true;
        current.hovering = true;
        enqueueRow(row, current);
      }, hoverDelayMs);
    }

    if (settings.displayMode === 'replace' && row.classList.contains('cxe-row-replace')) {
      row.classList.add('cxe-peek');
    }
  }

  function onPointerOut(event: Event): void {
    const target = event.target as Element | null;
    if (!target || typeof target.closest !== 'function') return;
    const row = target.closest(CHAT_SELECTORS.row) as Element | null;
    if (!row) return;
    const related = (event as MouseEvent).relatedTarget as Node | null;
    if (related && row.contains(related)) return;

    const state = rows.get(row);
    if (state?.hoverTimer) {
      clearTimeout(state.hoverTimer);
      state.hoverTimer = null;
    }
    if (state) state.hovering = false;
    row.classList.remove('cxe-peek');
  }

  function onClick(event: MouseEvent): void {
    const target = event.target as Element | null;
    if (!target || typeof target.closest !== 'function') return;
    const retry = target.closest(`.${RETRY_CLASS}`) as HTMLElement | null;
    if (retry) {
      event.preventDefault();
      event.stopPropagation();
      const row = retry.closest(CHAT_SELECTORS.row) as Element | null;
      if (row) retryRow(row);
      return;
    }
    const line = target.closest('.cxe-line') as HTMLElement | null;
    if (!line) return;
    if (line.dataset.tier === 'pending' || line.dataset.tier === 'retry') return;
    if (target.closest('a')) return;
    if (doc.getSelection?.()?.toString?.()) return;

    event.preventDefault();
    event.stopPropagation();
    openRefineFor(line);
  }

  // ---- Lifecycle -----------------------------------------------------------

  function resetAll(): void {
    generation += 1;
    pipeline.clear();
    removeAllInjected();
    ui.dismissToast();
    ui.closeRefine();
    clearTitleBadge();
    visibility.reset();
    rows = new WeakMap();
    recent = [];
    liveRows.clear();
    deferredRows.clear();
    setupNoticeShown = false;
    pendingRows.clear();
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    activeRefineToken = 0;
  }

  function stopFinderAndDetach(): void {
    if (finderTimer !== null) {
      clearInterval(finderTimer);
      finderTimer = null;
    }
    detachChat();
  }

  function activate(): void {
    if (finderTimer === null) finderTimer = setInterval(tick, finderIntervalMs);
    if (chatRoot && chatRoot.isConnected) scanRows();
    else tick();
  }

  async function handleSettingsChange(next: Settings): Promise<void> {
    // The login is filled in automatically; changing only it must not reset the chat.
    const loginOnly = settingsKeyExceptLogin(next) === settingsKeyExceptLogin(settings);
    settings = next;
    if (loginOnly) {
      detectedLogin = null;
      return;
    }
    try {
      secrets = await readSecrets();
    } catch {
      // keep the previous secrets
    }
    localOk = await probeLocal();
    plan = computePlan();
    resetAll();
    if (next.enabled) activate();
    else stopFinderAndDetach();
  }

  async function start(): Promise<void> {
    if (started) return;
    started = true;

    doc.addEventListener('pointerdown', onPointerDown, true);
    doc.addEventListener('keydown', onPointerKeyDown, true);
    doc.addEventListener('pointerover', onPointerOver, true);
    doc.addEventListener('pointerout', onPointerOut, true);
    doc.addEventListener('click', onClick, true);
    window.addEventListener('focus', onTitleFocus);
    doc.addEventListener('visibilitychange', onVisibilityChange);

    injectChatStyles();
    offLocal = localEngine.onStatus(onLocalStatus);
    registerStatusHandler();

    settings = await readSettings();
    try {
      secrets = await readSecrets();
    } catch {
      secrets = {};
    }
    localOk = await probeLocal();
    plan = computePlan();
    unsubscribeSettings = subscribeSettings((next) => {
      void handleSettingsChange(next);
    });

    if (settings.enabled) activate();
  }

  function stop(): void {
    if (!started) return;
    started = false;

    unsubscribeSettings?.();
    unsubscribeSettings = null;
    offLocal?.();
    offLocal = null;

    stopFinderAndDetach();
    resetAll();

    doc.removeEventListener('pointerdown', onPointerDown, true);
    doc.removeEventListener('keydown', onPointerKeyDown, true);
    doc.removeEventListener('pointerover', onPointerOver, true);
    doc.removeEventListener('pointerout', onPointerOut, true);
    doc.removeEventListener('click', onClick, true);
    window.removeEventListener('focus', onTitleFocus);
    doc.removeEventListener('visibilitychange', onVisibilityChange);
    clearTitleBadge();
    if (audioCtx) {
      try {
        void audioCtx.close();
      } catch {
        // ignore
      }
      audioCtx = null;
    }
    chimePending = false;

    if (messageHandler) {
      runtimeApi()?.onMessage?.removeListener?.(messageHandler);
      messageHandler = null;
    }

    ui.destroy();
    localEngine.destroy();
  }

  const pipeline = new Pipeline({
    ...options.pipelineOptions,
    runner: runTasks,
    onResult: onPipelineResult,
  });

  return { start, stop, tick, getStatus };
}
