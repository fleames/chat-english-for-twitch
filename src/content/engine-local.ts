export type Availability = 'available' | 'downloadable' | 'downloading' | 'unavailable';

export interface TranslatorInstance {
  translate(text: string): Promise<string>;
  destroy?(): void;
}

export interface DetectorInstance {
  detect(text: string): Promise<Array<{ detectedLanguage: string; confidence: number }>>;
  destroy?(): void;
}

export interface BuiltinTranslator {
  availability(options: { sourceLanguage: string; targetLanguage: string }): Promise<Availability>;
  create(options: {
    sourceLanguage: string;
    targetLanguage: string;
    monitor?: (monitor: EventTarget) => void;
  }): Promise<TranslatorInstance>;
}

export interface BuiltinLanguageDetector {
  availability?(options?: unknown): Promise<Availability | Availability[]>;
  create(options?: { monitor?: (monitor: EventTarget) => void }): Promise<DetectorInstance>;
}

export interface AiRoot {
  Translator?: BuiltinTranslator;
  LanguageDetector?: BuiltinLanguageDetector;
}

export type SlotState = 'idle' | 'creating' | 'ready' | 'needs-gesture' | 'unsupported' | 'failed';

export interface SlotInfo {
  key: string;
  source: string;
  state: SlotState;
  progress: number | null;
}

export interface LocalStatus {
  supported: boolean;
  detectorSupported: boolean;
  slots: SlotInfo[];
  downloading: boolean;
  /** Source language of a pair waiting for a user gesture, or "detector". */
  needsGesture: string | null;
  hasReady: boolean;
}

export class ModelNotReadyError extends Error {
  readonly code = 'model-not-ready';
  constructor(
    public readonly modelKey: string,
    public readonly state: 'creating' | 'needs-gesture',
  ) {
    super(`On-device model for ${modelKey} is not ready (${state})`);
    this.name = 'ModelNotReadyError';
  }
}

export class UnsupportedError extends Error {
  readonly code = 'unsupported';
  constructor(reason: string) {
    super(`On-device translation is unavailable (${reason})`);
    this.name = 'UnsupportedError';
  }
}

export interface LocalEngine {
  isSupported(): boolean;
  /** Async capability probe: false when the API exists but every language pair is unavailable. */
  available(): Promise<boolean>;
  detectorSupported(): boolean;
  status(): LocalStatus;
  onStatus(callback: (status: LocalStatus) => void): () => void;
  detect(text: string): Promise<{ lang: string; confidence: number } | null>;
  translate(text: string, lang: string | null): Promise<{ text: string; lang: string }>;
  /** Call synchronously from a user-activation handler (click, keydown). */
  gesture(): void;
  destroy(): void;
}

interface Slot {
  key: string;
  kind: 'tr' | 'det';
  source: string;
  state: SlotState;
  progress: number | null;
  instance: TranslatorInstance | DetectorInstance | null;
  createPromise: Promise<void> | null;
  gestureAttempts: number;
  failures: number;
  lastError: unknown;
  failedAt: number;
  availability: () => Promise<Availability>;
  create: (onMonitor: (monitor: EventTarget) => void) => Promise<TranslatorInstance | DetectorInstance>;
}

const DET_KEY = 'det:auto';
const TARGET = 'en';
const MAX_GESTURE_ATTEMPTS = 3;
const MAX_CONSECUTIVE_FAILURES = 3;
const RETRY_FAILED_AFTER_MS = 60_000;

/** Chrome/Opera Translator language code, or null when the tag can't be used. */
export function toTranslatorLang(tag: unknown): string | null {
  const [base, ...subtags] = String(tag ?? '')
    .trim()
    .toLowerCase()
    .split(/[-_]/);
  if (!base || base === 'und' || subtags.includes('latn')) return null;
  if (base === 'zh') return subtags.includes('hant') ? 'zh-Hant' : 'zh';
  return base;
}

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

export function createLocalEngine(root: AiRoot = globalThis as unknown as AiRoot): LocalEngine {
  const translatorApi = root.Translator;
  const detectorApi = root.LanguageDetector;
  const slots = new Map<string, Slot>();
  const listeners = new Set<(status: LocalStatus) => void>();
  let destroyed = false;

  function status(): LocalStatus {
    const all = [...slots.values()];
    const labels: SlotInfo[] = all.map((slot) => ({
      key: slot.key,
      source: slot.kind === 'det' ? 'auto' : slot.source,
      state: slot.state,
      progress: slot.progress,
    }));
    const pending = all.find((slot) => slot.state === 'needs-gesture');
    return {
      supported: !!translatorApi && !destroyed,
      detectorSupported: !!detectorApi && !destroyed,
      slots: labels,
      downloading: all.some((slot) => slot.state === 'creating' && slot.progress !== null),
      needsGesture: pending ? (pending.kind === 'det' ? 'detector' : pending.source) : null,
      hasReady: all.some((slot) => slot.kind === 'tr' && slot.state === 'ready' && slot.instance !== null),
    };
  }

  function emit(): void {
    if (listeners.size === 0) return;
    const snapshot = status();
    for (const listener of [...listeners]) {
      try {
        listener(snapshot);
      } catch {
        // Subscribers must never break the engine.
      }
    }
  }

  function setState(slot: Slot, state: SlotState): void {
    if (slot.state === state) return;
    slot.state = state;
    emit();
  }

  function translatorSlot(source: string): Slot {
    const key = `tr:${source}:${TARGET}`;
    let slot = slots.get(key);
    if (!slot) {
      const api = translatorApi!;
      slot = {
        key,
        kind: 'tr',
        source,
        state: 'idle',
        progress: null,
        instance: null,
        createPromise: null,
        gestureAttempts: 0,
        failures: 0,
        lastError: null,
        failedAt: 0,
        availability: () => api.availability({ sourceLanguage: source, targetLanguage: TARGET }),
        create: (onMonitor) =>
          api.create({ sourceLanguage: source, targetLanguage: TARGET, monitor: onMonitor }),
      };
      slots.set(key, slot);
    }
    return slot;
  }

  function detectorSlot(): Slot {
    let slot = slots.get(DET_KEY);
    if (!slot) {
      const api = detectorApi!;
      slot = {
        key: DET_KEY,
        kind: 'det',
        source: 'auto',
        state: 'idle',
        progress: null,
        instance: null,
        createPromise: null,
        gestureAttempts: 0,
        failures: 0,
        lastError: null,
        failedAt: 0,
        availability: async () => {
          if (typeof api.availability !== 'function') return 'available';
          const value = await api.availability();
          return Array.isArray(value) ? value[0] ?? 'unavailable' : value;
        },
        create: (onMonitor) => api.create({ monitor: onMonitor }),
      };
      slots.set(DET_KEY, slot);
    }
    return slot;
  }

  function failCreate(slot: Slot, error: unknown, viaGesture: boolean): Error {
    const name = (error as { name?: string } | undefined)?.name;
    if (name === 'NotAllowedError') {
      if (viaGesture) slot.gestureAttempts += 1;
      if (slot.gestureAttempts >= MAX_GESTURE_ATTEMPTS) {
        setState(slot, 'unsupported');
        return new UnsupportedError(slot.key);
      }
      setState(slot, 'needs-gesture');
      return new ModelNotReadyError(slot.key, 'needs-gesture');
    }
    if (name === 'NotSupportedError') {
      setState(slot, 'unsupported');
      return new UnsupportedError(slot.key);
    }
    slot.lastError = error;
    slot.failedAt = Date.now();
    setState(slot, 'failed');
    return toError(error);
  }

  /** Starts creation; `slot.create` is called synchronously so a fresh gesture stays valid. */
  function instantiate(slot: Slot, viaGesture: boolean): Promise<void> {
    setState(slot, 'creating');
    let created: Promise<TranslatorInstance | DetectorInstance>;
    try {
      created = slot.create((monitor) => {
        monitor.addEventListener('downloadprogress', (event) => {
          const loaded = (event as Event & { loaded?: number }).loaded;
          slot.progress = typeof loaded === 'number' ? loaded : null;
          emit();
        });
      });
    } catch (error) {
      slot.progress = null;
      return Promise.reject(failCreate(slot, error, viaGesture));
    }

    const wrapped = Promise.resolve(created).then(
      (instance) => {
        if (destroyed) {
          try {
            instance.destroy?.();
          } catch {
            // ignore
          }
          return;
        }
        slot.instance = instance;
        slot.progress = null;
        slot.failures = 0;
        setState(slot, 'ready');
      },
      (error) => {
        slot.progress = null;
        throw failCreate(slot, error, viaGesture);
      },
    );
    slot.createPromise = wrapped.then(
      () => undefined,
      () => undefined,
    );
    return wrapped;
  }

  async function acquire(slot: Slot): Promise<TranslatorInstance | DetectorInstance> {
    if (slot.state === 'ready' && slot.instance) return slot.instance;
    if (slot.state === 'unsupported') throw new UnsupportedError(slot.key);
    if (slot.state === 'needs-gesture') throw new ModelNotReadyError(slot.key, 'needs-gesture');
    if (slot.state === 'creating') throw new ModelNotReadyError(slot.key, 'creating');
    if (slot.state === 'failed') {
      if (Date.now() - slot.failedAt < RETRY_FAILED_AFTER_MS) throw toError(slot.lastError);
      setState(slot, 'idle');
    }

    const availability = await slot.availability().catch(() => 'available' as Availability);
    if (availability === 'unavailable') {
      setState(slot, 'unsupported');
      throw new UnsupportedError(slot.key);
    }
    if (availability === 'downloadable' || availability === 'downloading') {
      setState(slot, 'needs-gesture');
      throw new ModelNotReadyError(slot.key, 'needs-gesture');
    }

    await instantiate(slot, false);
    if (slot.instance) return slot.instance;
    throw new ModelNotReadyError(slot.key, 'creating');
  }

  async function available(): Promise<boolean> {
    if (!translatorApi || destroyed) return false;
    try {
      const pairs: Array<[string, string]> = [
        ['es', TARGET],
        ['fr', TARGET],
      ];
      const results = await Promise.all(
        pairs.map(([sourceLanguage, targetLanguage]) =>
          translatorApi.availability({ sourceLanguage, targetLanguage }).catch(() => 'unavailable' as Availability),
        ),
      );
      return results.some(
        (value) => value === 'available' || value === 'downloadable' || value === 'downloading',
      );
    } catch {
      return false;
    }
  }

  async function detect(text: string): Promise<{ lang: string; confidence: number } | null> {
    if (!detectorApi || destroyed) return null;
    const slot = detectorSlot();
    try {
      const instance = (await acquire(slot)) as DetectorInstance;
      const results = await instance.detect(text);
      const top = results?.[0];
      if (!top?.detectedLanguage) return null;
      return { lang: top.detectedLanguage, confidence: top.confidence ?? 0 };
    } catch {
      return null;
    }
  }

  async function translate(text: string, lang: string | null): Promise<{ text: string; lang: string }> {
    if (!translatorApi || destroyed) throw new UnsupportedError('translator');
    const source = toTranslatorLang(lang);
    if (!source || source === TARGET) throw new UnsupportedError(`source:${lang ?? 'unknown'}`);

    const slot = translatorSlot(source);
    const instance = (await acquire(slot)) as TranslatorInstance;
    try {
      const output = await instance.translate(text);
      slot.failures = 0;
      return { text: output, lang: source };
    } catch (error) {
      const name = (error as { name?: string } | undefined)?.name;
      if (name === 'NotAllowedError') {
        setState(slot, 'needs-gesture');
        throw new ModelNotReadyError(slot.key, 'needs-gesture');
      }
      if (name === 'NotSupportedError') {
        setState(slot, 'unsupported');
        throw new UnsupportedError(slot.key);
      }
      slot.failures += 1;
      if (slot.failures >= MAX_CONSECUTIVE_FAILURES) {
        try {
          slot.instance?.destroy?.();
        } catch {
          // ignore
        }
        slot.instance = null;
        slot.failures = 0;
        setState(slot, 'idle');
      }
      throw toError(error);
    }
  }

  function gesture(): void {
    if (destroyed) return;
    if (detectorApi && !slots.has(DET_KEY)) detectorSlot();
    for (const slot of [...slots.values()]) {
      if (slot.state === 'needs-gesture' || (slot.kind === 'det' && slot.state === 'idle')) {
        void instantiate(slot, true).catch(() => {});
      }
    }
  }

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    for (const slot of slots.values()) {
      try {
        slot.instance?.destroy?.();
      } catch {
        // ignore
      }
      slot.instance = null;
      slot.state = 'idle';
    }
    slots.clear();
    emit();
    listeners.clear();
  }

  return {
    isSupported: () => !!translatorApi && !destroyed,
    available,
    detectorSupported: () => !!detectorApi && !destroyed,
    status,
    onStatus(callback) {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    detect,
    translate,
    gesture,
    destroy,
  };
}
