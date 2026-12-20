import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createController, type ControllerOptions } from '@/content/controller';
import { ModelNotReadyError, type LocalEngine, type LocalStatus } from '@/content/engine-local';
import type { InChatUi, RefineHandle, RefineInput, RefineState, ToastInput } from '@/content/ui';
import type { VisibilityTracker } from '@/content/visibility';
import { DEFAULT_SETTINGS, type Secrets, type Settings } from '@/shared/settings';
import { LIVE_ROW_HTML, mountChat } from './fixtures/rows';

async function wait(ms = 20): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function addRow(html: string): Element {
  const container = document.querySelector('[data-test-selector="chat-scrollable-area__message-container"]')!;
  const holder = document.createElement('div');
  holder.innerHTML = html;
  const row = holder.firstElementChild!;
  container.append(row);
  return row;
}

function makeLocal(
  overrides: {
    supported?: boolean;
    translate?: LocalEngine['translate'];
    detect?: LocalEngine['detect'];
  } = {},
) {
  const status: LocalStatus = {
    supported: overrides.supported ?? true,
    detectorSupported: true,
    slots: [],
    downloading: false,
    needsGesture: null,
    hasReady: true,
  };
  const listeners = new Set<(value: LocalStatus) => void>();
  const translate = vi.fn(
    overrides.translate ?? (async (text: string, lang: string | null) => ({ text: `EN:${text}`, lang: lang ?? 'es' })),
  );
  const detect = vi.fn(overrides.detect ?? (async () => ({ lang: 'es', confidence: 0.95 })));
  const engine: LocalEngine = {
    isSupported: () => status.supported,
    available: vi.fn(async () => status.supported),
    detectorSupported: () => true,
    status: () => status,
    onStatus: (callback) => {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    detect,
    translate,
    gesture: vi.fn(),
    destroy: vi.fn(),
  };
  return { engine, translate, detect, status, emit: () => listeners.forEach((listener) => listener(status)) };
}

function makeUi() {
  const toasts: ToastInput[] = [];
  const refine: {
    openCount: number;
    anchor: Element | null;
    input: RefineInput | null;
    states: RefineState[];
  } = { openCount: 0, anchor: null, input: null, states: [] };
  const ui: InChatUi = {
    toast(input) {
      toasts.push(input);
    },
    dismissToast() {},
    openRefine(anchor, input) {
      refine.openCount += 1;
      refine.anchor = anchor;
      refine.input = input;
      refine.states = [];
      const handle: RefineHandle = {
        setState(state) {
          refine.states.push(state);
        },
        close() {},
      };
      return handle;
    },
    closeRefine() {},
    isRefineOpen: () => false,
    destroy() {},
  };
  return { ui, toasts, refine };
}

function makeVisibility(initial = true) {
  let visible = initial;
  const watchers = new Map<Element, Set<(value: boolean) => void>>();
  const tracker: VisibilityTracker = {
    visible: () => visible,
    watch(el, callback) {
      let set = watchers.get(el);
      if (!set) {
        set = new Set();
        watchers.set(el, set);
      }
      set.add(callback);
      callback(visible);
      return () => set!.delete(callback);
    },
    reset() {
      watchers.clear();
    },
    destroy() {
      watchers.clear();
    },
  };
  return {
    tracker,
    set(value: boolean) {
      visible = value;
      for (const set of watchers.values()) for (const callback of [...set]) callback(value);
    },
  };
}

interface SetupOptions {
  settings?: Partial<Settings>;
  secrets?: Secrets;
  local?: ReturnType<typeof makeLocal>;
  uiFixture?: ReturnType<typeof makeUi>;
  visibility?: ReturnType<typeof makeVisibility>;
  sendMessage?: (message: unknown) => Promise<unknown>;
  chime?: () => void;
  pipelineOptions?: ControllerOptions['pipelineOptions'];
}

async function setup(options: SetupOptions = {}) {
  let settings: Settings = { ...DEFAULT_SETTINGS, ...options.settings };
  const subscribers = new Set<(value: Settings) => void>();
  const local = options.local ?? makeLocal();
  const uiFixture = options.uiFixture ?? makeUi();
  const visibility = options.visibility ?? makeVisibility();
  const sendMessage = vi.fn(options.sendMessage ?? (async () => ({ ok: true, results: [] })));
  const chime = vi.fn(options.chime ?? (() => {}));

  const controller = createController({
    localEngine: local.engine,
    sendMessage,
    chime,
    readSettings: async () => settings,
    readSecrets: async () => options.secrets ?? {},
    subscribeSettings: (callback) => {
      subscribers.add(callback);
      return () => subscribers.delete(callback);
    },
    ui: uiFixture.ui,
    visibility: visibility.tracker,
    hoverDelayMs: 5,
    finderIntervalMs: 60_000,
    pipelineOptions: {
      baseBackoffMs: 5,
      maxBackoffMs: 20,
      perfectWindowMs: 15,
      ...options.pipelineOptions,
    },
  });
  await controller.start();

  return {
    controller,
    local,
    ui: uiFixture,
    visibility,
    sendMessage,
    chime,
    async changeSettings(patch: Partial<Settings>) {
      settings = { ...settings, ...patch };
      for (const callback of [...subscribers]) callback(settings);
      await wait(25);
    },
  };
}

beforeEach(() => {
  document.body.innerHTML = '';
  mountChat([]);
});

describe('controller', () => {
  it('automatically translates a new foreign row inline with the on-device engine', async () => {
    const fixture = await setup({ settings: { engine: 'ondevice' } });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(35);

    expect(fixture.local.translate).toHaveBeenCalledTimes(1);
    const line = row.querySelector<HTMLElement>('.cxe-line');
    expect(line).not.toBeNull();
    expect(line!.dataset.engine).toBe('ondevice');
    expect(line!.dataset.tier).toBe('instant');
    expect(line!.querySelector('.cxe-lang')!.textContent).toBe('ES');
    expect(line!.textContent).toContain('EN:hola');
    expect(line!.textContent).toContain('amigos');
    expect(line!.querySelector('img[alt="KEKW"]')).not.toBeNull();
    expect(line!.textContent).toContain('@juan');
    expect(line!.querySelector('a[href="https://example.com"]')).not.toBeNull();

    const status = fixture.controller.getStatus();
    expect(status.foundChat).toBe(true);
    expect(status.stats.translated).toBe(1);
    expect(status.sourceLang).toBe('es');
    fixture.controller.stop();
  });

  it('keeps one line across re-renders and repairs a line Twitch removed', async () => {
    const fixture = await setup({ settings: { engine: 'ondevice' } });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(35);

    // Re-render noise inside the row (hover buttons and the like) must not duplicate anything.
    const noise = document.createElement('div');
    noise.className = 'chat-line__message-hover-buttons';
    row.append(noise);
    await wait(25);
    expect(row.querySelectorAll('.cxe-line').length).toBe(1);

    // Twitch rebuilds the row and drops our line; the controller puts it back.
    row.querySelector('.cxe-line')!.remove();
    const noise2 = document.createElement('div');
    row.append(noise2);
    await wait(25);
    expect(row.querySelectorAll('.cxe-line').length).toBe(1);
    expect(fixture.local.translate).toHaveBeenCalledTimes(1);
    fixture.controller.stop();
  });

  it('re-translates an edited row and removes the stale line', async () => {
    const fixture = await setup({ settings: { engine: 'ondevice' } });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(35);

    row.querySelector('[data-a-target="chat-message-text"]')!.textContent = 'adios ';
    await wait(40);

    const lines = row.querySelectorAll('.cxe-line');
    expect(lines.length).toBe(1);
    expect(lines[0]!.textContent).toContain('EN:adios');
    expect(lines[0]!.textContent).not.toContain('EN:hola');
    expect(fixture.local.translate).toHaveBeenCalledTimes(2);
    fixture.controller.stop();
  });

  it('never renders a result for a row removed while its translation is in flight', async () => {
    let resolveTranslation!: (value: { text: string; lang: string }) => void;
    const local = makeLocal({
      translate: () =>
        new Promise((resolve) => {
          resolveTranslation = resolve;
        }),
    });
    const fixture = await setup({ settings: { engine: 'ondevice' }, local });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(30);
    expect(local.translate).toHaveBeenCalledTimes(1);

    row.remove();
    await wait(10);
    resolveTranslation({ text: 'EN:late', lang: 'es' });
    await wait(25);

    expect(document.querySelectorAll('.cxe-line').length).toBe(0);
    expect(fixture.controller.getStatus().stats.translated).toBe(0);
    fixture.controller.stop();
  });

  it('ignores in-flight results after the extension is turned off and cleans everything up', async () => {
    let resolveTranslation!: (value: { text: string; lang: string }) => void;
    const local = makeLocal({
      translate: () =>
        new Promise((resolve) => {
          resolveTranslation = resolve;
        }),
    });
    const fixture = await setup({ settings: { engine: 'ondevice' }, local });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(30);
    expect(local.translate).toHaveBeenCalledTimes(1);

    await fixture.changeSettings({ enabled: false });
    resolveTranslation({ text: 'EN:late', lang: 'es' });
    await wait(25);

    expect(row.querySelector('.cxe-line')).toBeNull();
    expect(fixture.controller.getStatus().enabled).toBe(false);
    fixture.controller.stop();
  });

  it('removes lines on disable and translates the chat again on re-enable', async () => {
    const fixture = await setup({ settings: { engine: 'ondevice' } });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(35);
    expect(row.querySelector('.cxe-line')).not.toBeNull();

    await fixture.changeSettings({ enabled: false });
    expect(row.querySelector('.cxe-line')).toBeNull();

    await fixture.changeSettings({ enabled: true });
    await wait(30);
    expect(row.querySelector('.cxe-line')).not.toBeNull();
    // The same message is served from the pipeline cache after re-enabling.
    expect(fixture.local.translate).toHaveBeenCalledTimes(1);
    fixture.controller.stop();
  });

  it('skips English messages without calling an engine', async () => {
    const fixture = await setup({ settings: { engine: 'ondevice' } });
    const english = LIVE_ROW_HTML.replace('hola ', 'hello ').replace(' amigos ', ' everyone ');
    const row = addRow(english);
    fixture.controller.tick();
    await wait(35);

    expect(row.querySelector('.cxe-line')).toBeNull();
    expect(fixture.local.translate).not.toHaveBeenCalled();
    expect(fixture.controller.getStatus().stats.skipped).toBeGreaterThanOrEqual(1);
    fixture.controller.stop();
  });

  it('shows one setup notice and skips rows when no engine is available', async () => {
    const fixture = await setup({ settings: { engine: 'ondevice' }, local: makeLocal({ supported: false }) });
    addRow(LIVE_ROW_HTML);
    addRow(LIVE_ROW_HTML.replace('hola ', 'buenos dias '));
    fixture.controller.tick();
    await wait(35);

    expect(document.querySelectorAll('.cxe-line').length).toBe(0);
    const setupToasts = fixture.ui.toasts.filter((toast) => toast.actionLabel === 'Open options');
    expect(setupToasts.length).toBe(1);
    expect(setupToasts[0]!.text).toContain('Add a translation engine');
    fixture.controller.stop();
  });

  it('treats the on-device engine as unavailable when its availability probe fails', async () => {
    const local = makeLocal({ supported: true });
    local.engine.available = vi.fn(async () => false);
    const fixture = await setup({ settings: { engine: 'ondevice' }, local });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(35);

    expect(row.querySelector('.cxe-line')).toBeNull();
    expect(local.translate).not.toHaveBeenCalled();
    expect(fixture.controller.getStatus().local.supported).toBe(false);
    expect(fixture.ui.toasts.some((toast) => toast.text?.includes('Add a translation engine'))).toBe(true);
    fixture.controller.stop();
  });

  it('falls back to the AI engine in auto mode when on-device is unavailable', async () => {
    const sendMessage = vi.fn(async (message: unknown) => {
      const msg = message as { type: string; items: Array<{ id: string; text: string }> };
      if (msg.type === 'cxe:llm.batch') {
        return {
          ok: true,
          results: msg.items.map((item) => ({
            id: item.id,
            ok: true,
            text: `AI:${item.text}`,
            lang: 'es',
            engine: 'perfect',
          })),
        };
      }
      return { ok: true, results: [] };
    });
    const fixture = await setup({
      settings: { engine: 'auto', llmProvider: 'ollama', llmModel: 'mock' },
      local: makeLocal({ supported: false }),
      sendMessage,
      pipelineOptions: { perfectWindowMs: 5 },
    });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(60);

    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'cxe:llm.batch' }));
    const line = row.querySelector<HTMLElement>('.cxe-line');
    expect(line).not.toBeNull();
    expect(line!.dataset.engine).toBe('perfect');
    expect(line!.dataset.tier).toBe('perfect');
    expect(line!.textContent).toContain('AI:hola');
    fixture.controller.stop();
  });

  it('does not draw a duplicate line when the model says the message is already English', async () => {
    const sendMessage = vi.fn(async (message: unknown) => {
      const msg = message as { type: string; items: Array<{ id: string; text: string }> };
      if (msg.type === 'cxe:llm.batch') {
        return {
          ok: true,
          results: msg.items.map((item) => ({
            id: item.id,
            ok: true,
            text: item.text,
            lang: 'en',
            engine: 'perfect',
          })),
        };
      }
      return { ok: true, results: [] };
    });
    const fixture = await setup({
      settings: { engine: 'perfect', llmProvider: 'deepseek' },
      secrets: { llmKey: 'k' },
      sendMessage,
      pipelineOptions: { perfectWindowMs: 5 },
    });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(60);

    expect(sendMessage).toHaveBeenCalled();
    expect(row.querySelector('.cxe-line')).toBeNull();
    const status = fixture.controller.getStatus();
    expect(status.stats.translated).toBe(0);
    expect(status.stats.skipped).toBeGreaterThanOrEqual(1);
    fixture.controller.stop();
  });

  it('ignores an echo even when the engine does not report a language', async () => {
    const local = makeLocal({
      translate: async (text: string) => ({ text, lang: 'es' }),
    });
    const fixture = await setup({ settings: { engine: 'ondevice' }, local });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(35);

    expect(row.querySelector('.cxe-line')).toBeNull();
    expect(fixture.controller.getStatus().stats.translated).toBe(0);
    fixture.controller.stop();
  });

  it('waits for hover in hover mode and translates on demand', async () => {
    const fixture = await setup({ settings: { engine: 'ondevice', displayMode: 'hover' } });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(30);

    expect(fixture.local.translate).not.toHaveBeenCalled();
    const text = row.querySelector('[data-a-target="chat-message-text"]')!;
    text.dispatchEvent(new Event('pointerover', { bubbles: true }));
    await wait(30);

    expect(fixture.local.translate).toHaveBeenCalledTimes(1);
    expect(row.querySelector('.cxe-line')).not.toBeNull();
    fixture.controller.stop();
  });

  it('replaces the original in replace mode and peeks on hover', async () => {
    const fixture = await setup({ settings: { engine: 'ondevice', displayMode: 'replace' } });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(35);

    const body = row.querySelector('[data-a-target="chat-line-message-body"]')!;
    expect(body.hasAttribute('data-cxe-orig')).toBe(true);
    expect(row.classList.contains('cxe-row-replace')).toBe(true);

    body.dispatchEvent(new Event('pointerover', { bubbles: true }));
    expect(row.classList.contains('cxe-peek')).toBe(true);

    body.dispatchEvent(new Event('pointerout', { bubbles: true }));
    expect(row.classList.contains('cxe-peek')).toBe(false);
    fixture.controller.stop();
  });

  it('sends cloud batches through the background and renders the result', async () => {
    const sendMessage = vi.fn(async (message: unknown) => {
      const msg = message as { type: string; items: Array<{ id: string; text: string }> };
      if (msg.type === 'cxe:cloud.translate') {
        return {
          ok: true,
          results: msg.items.map((item) => ({ id: item.id, ok: true, text: `CLOUD:${item.text}`, lang: 'es', engine: 'cloud' })),
        };
      }
      return { ok: true, results: [] };
    });
    const fixture = await setup({
      settings: { engine: 'cloud', cloudProvider: 'deepl' },
      secrets: { cloudKey: 'key' },
      local: makeLocal({ supported: false }),
      sendMessage,
    });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(35);

    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'cxe:cloud.translate', items: [expect.objectContaining({ text: 'hola ⟦1⟧ amigos ⟦2⟧ ⟦3⟧' })] }),
    );
    const line = row.querySelector<HTMLElement>('.cxe-line')!;
    expect(line.dataset.engine).toBe('cloud');
    expect(line.textContent).toContain('CLOUD:hola');
    fixture.controller.stop();
  });

  it('drops a pending job when its row leaves the viewport and re-queues it on return', async () => {
    const pending: Array<(value: { text: string; lang: string }) => void> = [];
    const local = makeLocal({
      translate: () =>
        new Promise((resolve) => {
          pending.push(resolve);
        }),
    });
    const visibility = makeVisibility();
    const fixture = await setup({
      settings: { engine: 'ondevice' },
      local,
      visibility,
      pipelineOptions: { concurrency: 1 },
    });

    const row1 = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(30);
    expect(local.translate).toHaveBeenCalledTimes(1);
    expect(pending).toHaveLength(1);

    const row2 = addRow(LIVE_ROW_HTML.replace('hola ', 'buenos dias '));
    await wait(25);
    expect(local.translate).toHaveBeenCalledTimes(1); // queued behind row 1

    visibility.set(false);
    await wait(15);
    visibility.set(true);
    await wait(15);
    expect(local.translate).toHaveBeenCalledTimes(1); // still queued, not translated while hidden

    pending[0]!({ text: 'EN:row1', lang: 'es' });
    await wait(25);
    expect(local.translate).toHaveBeenCalledTimes(2); // row 2 is picked up now
    expect(pending).toHaveLength(2);
    pending[1]!({ text: 'EN:row2', lang: 'es' });
    await wait(25);

    expect(row1.querySelector('.cxe-line')?.textContent).toContain('EN:row1');
    expect(row2.querySelector('.cxe-line')?.textContent).toContain('EN:row2');
    fixture.controller.stop();
  });

  it('refines a translation on click and applies the AI version in place', async () => {
    const sendMessage = vi.fn(async (message: unknown) => {
      if ((message as { type?: string }).type === 'cxe:llm.refine') {
        return { ok: true, en: 'hey friends ⟦1⟧ ⟦2⟧ ⟦3⟧', lang: 'es', note: 'casual' };
      }
      return { ok: true, results: [] };
    });
    const fixture = await setup({
      settings: { engine: 'ondevice', llmProvider: 'deepseek' },
      secrets: { llmKey: 'sk-test' },
      sendMessage,
    });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(35);

    const line = row.querySelector<HTMLElement>('.cxe-line')!;
    line.querySelector('.cxe-perfect')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await wait(25);

    expect(fixture.ui.refine.openCount).toBe(1);
    expect(fixture.ui.refine.input!.source).toBe('hola ⟦1⟧ amigos ⟦2⟧ ⟦3⟧');
    expect(fixture.ui.refine.states[0]).toEqual({ status: 'loading' });
    expect(fixture.ui.refine.states[fixture.ui.refine.states.length - 1]).toMatchObject({
      status: 'ready',
      text: 'hey friends ⟦1⟧ ⟦2⟧ ⟦3⟧',
      note: 'casual',
    });
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'cxe:llm.refine', text: 'hola ⟦1⟧ amigos ⟦2⟧ ⟦3⟧' }),
    );

    fixture.ui.refine.input!.onUse('hey friends ⟦1⟧ ⟦2⟧ ⟦3⟧');
    expect(line.dataset.tier).toBe('perfect');
    expect(line.textContent).toContain('hey friends');
    expect(line.querySelector('img[alt="KEKW"]')).not.toBeNull();
    expect(line.textContent).toContain('@juan');
    fixture.controller.stop();
  });

  it('surfaces a refine error in the popover', async () => {
    const sendMessage = vi.fn(async (message: unknown) => {
      if ((message as { type?: string }).type === 'cxe:llm.refine') {
        return { ok: false, error: { code: 'config', message: 'Missing API key for Perfect English', fatal: true } };
      }
      return { ok: true, results: [] };
    });
    const fixture = await setup({
      settings: { engine: 'ondevice', llmProvider: 'deepseek' },
      secrets: {},
      sendMessage,
    });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(35);

    row.querySelector('.cxe-perfect')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await wait(25);

    expect(fixture.ui.refine.states[fixture.ui.refine.states.length - 1]).toEqual({
      status: 'error',
      error: 'Missing API key for Perfect English',
      code: 'config',
    });
    fixture.controller.stop();
  });

  it('dings and shows a notice when someone @mentions the signed-in user', async () => {
    const fixture = await setup({ settings: { engine: 'ondevice', twitchLogin: 'juan' } });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(35);

    expect(fixture.chime).toHaveBeenCalledTimes(1);
    const notices = fixture.ui.toasts.filter((toast) => toast.kind === 'mention');
    expect(notices).toHaveLength(1);
    expect(notices[0]!.text).toContain('@maria');
    expect(notices[0]!.text).toContain('mentioned you');
    expect(row.classList.contains('cxe-row-mention')).toBe(true);
    expect(row.querySelector('.cxe-line')).not.toBeNull();
    fixture.controller.stop();
  });

  it('ignores mentions of other people', async () => {
    const fixture = await setup({ settings: { engine: 'ondevice', twitchLogin: 'someoneelse' } });
    addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(35);
    expect(fixture.chime).not.toHaveBeenCalled();
    expect(fixture.ui.toasts.some((toast) => toast.kind === 'mention')).toBe(false);
    fixture.controller.stop();
  });

  it('ignores your own message mentioning yourself', async () => {
    const fixture = await setup({ settings: { engine: 'ondevice', twitchLogin: 'maria' } });
    addRow(LIVE_ROW_HTML.replace('@juan', '@maria'));
    fixture.controller.tick();
    await wait(35);
    expect(fixture.chime).not.toHaveBeenCalled();
    expect(fixture.ui.toasts.some((toast) => toast.kind === 'mention')).toBe(false);
    fixture.controller.stop();
  });

  it('respects the mention master switch', async () => {
    const fixture = await setup({
      settings: { engine: 'ondevice', twitchLogin: 'juan', mentionAlerts: false },
    });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(35);
    expect(fixture.chime).not.toHaveBeenCalled();
    expect(fixture.ui.toasts.some((toast) => toast.kind === 'mention')).toBe(false);
    expect(row.classList.contains('cxe-row-mention')).toBe(false);
    fixture.controller.stop();
  });

  it('can keep the sound off while still showing the visual notice', async () => {
    const fixture = await setup({
      settings: { engine: 'ondevice', twitchLogin: 'juan', mentionSound: false },
    });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(35);
    expect(fixture.chime).not.toHaveBeenCalled();
    expect(fixture.ui.toasts.some((toast) => toast.kind === 'mention')).toBe(true);
    expect(row.classList.contains('cxe-row-mention')).toBe(true);
    fixture.controller.stop();
  });

  it('counts unread mentions in the tab title while the tab is in the background', async () => {
    const hiddenSpy = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    const focusSpy = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    document.title = 'Twitch';
    const fixture = await setup({ settings: { engine: 'ondevice', twitchLogin: 'juan' } });
    addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(35);
    expect(document.title).toBe('(1) Twitch');

    window.dispatchEvent(new Event('focus'));
    expect(document.title).toBe('Twitch');

    fixture.controller.stop();
    hiddenSpy.mockRestore();
    focusSpy.mockRestore();
  });

  it('auto-detects the signed-in login from the page and fills it in', async () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      '<button data-a-target="user-menu-toggle" aria-label="Account menu"><img alt="Ak666\'s avatar" src="x"></button>',
    );
    const fixture = await setup({ settings: { engine: 'ondevice' } });
    const row = addRow(LIVE_ROW_HTML.replace('@juan', '@ak666'));
    fixture.controller.tick();
    await wait(35);

    expect(fixture.controller.getStatus().selfLogin).toBe('ak666');
    expect(fixture.chime).toHaveBeenCalledTimes(1);
    expect(fixture.ui.toasts.some((toast) => toast.kind === 'mention')).toBe(true);
    fixture.controller.stop();
  });
});

describe('controller under review fixes', () => {
  it('keeps translated lines as AI context and forgets them when the chat switches channel', async () => {
    const batches: Array<{ context?: string[] }> = [];
    const sendMessage = vi.fn(async (message: unknown) => {
      const msg = message as { type: string; items: Array<{ id: string; text: string }>; context?: string[] };
      if (msg.type === 'cxe:llm.batch') {
        batches.push(msg);
        return {
          ok: true,
          results: msg.items.map((item) => ({ id: item.id, ok: true, text: `AI:${item.text}`, lang: 'es' })),
        };
      }
      return { ok: true, results: [] };
    });
    const fixture = await setup({
      settings: { engine: 'perfect', llmProvider: 'deepseek' },
      secrets: { llmKey: 'k' },
      sendMessage,
      pipelineOptions: { perfectWindowMs: 5 },
    });

    const row1 = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(60);
    expect(row1.querySelector('.cxe-line')).not.toBeNull();
    expect(batches).toHaveLength(1);
    expect(batches[0]!.context ?? []).toEqual([]); // nothing has been translated yet

    addRow(LIVE_ROW_HTML.replace('hola ', 'adios ').replace('amigos', 'todos'));
    await wait(60);
    expect(batches).toHaveLength(2);
    expect(batches[1]!.context ?? []).toEqual(['hola ⟦1⟧ amigos ⟦2⟧ ⟦3⟧']); // the first translated line

    // SPA channel switch: Twitch replaces the chat DOM and the finder re-attaches to the new chat.
    document.body.innerHTML = '';
    mountChat([]);
    const row2 = addRow(LIVE_ROW_HTML.replace('hola ', 'que tal ').replace('amigos', 'gente'));
    fixture.controller.tick();
    await wait(60);
    expect(row2.querySelector('.cxe-line')).not.toBeNull();
    expect(batches.length).toBeGreaterThanOrEqual(3);
    expect(batches[batches.length - 1]!.context ?? []).toEqual([]); // the old channel's lines are gone

    addRow(LIVE_ROW_HTML.replace('hola ', 'buenas ').replace('amigos', 'noches'));
    await wait(60);
    expect(batches[batches.length - 1]!.context ?? []).toEqual(['que tal ⟦1⟧ gente ⟦2⟧ ⟦3⟧']);
    fixture.controller.stop();
  });

  it('shows a ✦ translating skeleton while the AI is the base engine and swaps in the answer', async () => {
    let batch: { items: Array<{ id: string; text: string }> } | null = null;
    let resolveBatch!: (value: unknown) => void;
    const sendMessage = vi.fn((message: unknown) => {
      if ((message as { type?: string }).type === 'cxe:llm.batch') {
        batch = message as { items: Array<{ id: string; text: string }> };
        return new Promise((resolve) => {
          resolveBatch = resolve;
        });
      }
      return Promise.resolve({ ok: true, results: [] });
    });
    const fixture = await setup({
      settings: { engine: 'perfect', llmProvider: 'deepseek' },
      secrets: { llmKey: 'k' },
      sendMessage,
      pipelineOptions: { perfectWindowMs: 5 },
    });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(40);

    const pending = row.querySelector<HTMLElement>('.cxe-line')!;
    expect(pending).not.toBeNull();
    expect(pending.dataset.tier).toBe('pending');
    expect(pending.textContent).toContain('translating');

    resolveBatch({
      ok: true,
      results: batch!.items.map((item) => ({ id: item.id, ok: true, text: `AI:${item.text}`, lang: 'es' })),
    });
    await wait(40);

    const line = row.querySelector<HTMLElement>('.cxe-line')!;
    expect(line.dataset.tier).toBe('perfect');
    expect(line.textContent).toContain('AI:hola');
    expect(line.textContent).not.toContain('translating');
    fixture.controller.stop();
  });

  it('shows ✦ Retry when the AI call fails and retries the row when the button is clicked', async () => {
    let calls = 0;
    const sendMessage = vi.fn(async (message: unknown) => {
      const msg = message as { type: string; items?: Array<{ id: string; text: string }> };
      if (msg.type === 'cxe:llm.batch') {
        calls += 1;
        if (calls === 1) return { ok: false, error: { code: 'network', message: 'boom', fatal: false } };
        return {
          ok: true,
          results: msg.items!.map((item) => ({ id: item.id, ok: true, text: `AI:${item.text}`, lang: 'es' })),
        };
      }
      return { ok: true, results: [] };
    });
    const fixture = await setup({
      settings: { engine: 'perfect', llmProvider: 'deepseek' },
      secrets: { llmKey: 'k' },
      sendMessage,
      pipelineOptions: { perfectWindowMs: 5, maxAttempts: 1, baseBackoffMs: 0 },
    });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(60);

    expect(row.textContent).toContain('Retry');
    expect(row.querySelector<HTMLElement>('.cxe-line')!.dataset.tier).toBe('retry');

    row.querySelector<HTMLElement>('.cxe-retry')!.click();
    await wait(60);

    expect(calls).toBe(2);
    const line = row.querySelector<HTMLElement>('.cxe-line')!;
    expect(line.dataset.tier).toBe('perfect');
    expect(line.textContent).toContain('AI:hola');
    expect(row.querySelector('.cxe-retry')).toBeNull();
    fixture.controller.stop();
  });

  it('keeps the instant line when the AI answer garbles the placeholders', async () => {
    const sendMessage = vi.fn(async (message: unknown) => {
      const msg = message as { type: string; items?: Array<{ id: string; text: string }> };
      if (msg.type === 'cxe:llm.batch') {
        return {
          ok: true,
          results: msg.items!.map((item) => ({ id: item.id, ok: true, text: 'This is bad ⟦9⟧', lang: 'es' })),
        };
      }
      return { ok: true, results: [] };
    });
    const fixture = await setup({
      settings: { engine: 'ondevice', perfectAuto: true, llmProvider: 'deepseek' },
      secrets: { llmKey: 'k' },
      sendMessage,
      pipelineOptions: { perfectWindowMs: 5 },
    });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(60);

    const line = row.querySelector<HTMLElement>('.cxe-line')!;
    expect(line.dataset.tier).toBe('instant');
    expect(line.textContent).toContain('EN:hola');
    expect(line.textContent).not.toContain('bad');
    expect(fixture.ui.toasts.some((toast) => (toast.text ?? '').includes('garbled'))).toBe(true);
    fixture.controller.stop();
  });

  it('re-enqueues a visible row evicted by a saturated queue once capacity frees', async () => {
    const pending: Array<(value: { text: string; lang: string }) => void> = [];
    const local = makeLocal({
      translate: () =>
        new Promise((resolve) => {
          pending.push(resolve);
        }),
    });
    const fixture = await setup({
      settings: { engine: 'ondevice' },
      local,
      pipelineOptions: { concurrency: 1, maxQueue: 1 },
    });

    const row1 = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(30);
    expect(pending).toHaveLength(1); // row1 in flight

    addRow(LIVE_ROW_HTML.replace('hola ', 'buenas ').replace('amigos', 'noches'));
    fixture.controller.tick();
    await wait(25);
    expect(pending).toHaveLength(1); // queued behind row1

    const row3 = addRow(LIVE_ROW_HTML.replace('hola ', 'feliz ').replace('amigos', 'año'));
    fixture.controller.tick();
    await wait(25); // row3 evicted the older queued row from the full queue

    pending[0]!({ text: 'EN:row1', lang: 'es' });
    await wait(25);
    expect(pending).toHaveLength(2);
    pending[1]!({ text: 'EN:row2', lang: 'es' });
    await wait(25);
    expect(pending).toHaveLength(3);
    pending[2]!({ text: 'EN:row3', lang: 'es' });
    await wait(30);

    const rows = [...document.querySelectorAll('.chat-line__message')];
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.querySelector('.cxe-line') !== null)).toBe(true);
    expect(local.translate).toHaveBeenCalledTimes(3);
    expect(row1.querySelector('.cxe-line')?.textContent).toContain('EN:row1');
    expect(row3.querySelector('.cxe-line')?.textContent).toContain('EN:row3');
    fixture.controller.stop();
  });

  it('lets a hover-mode row translate again after its pending job is dropped', async () => {
    const translate = vi.fn(async () => {
      throw new ModelNotReadyError('es', 'needs-gesture');
    });
    const visibility = makeVisibility();
    const fixture = await setup({
      settings: { engine: 'ondevice', displayMode: 'hover' },
      local: makeLocal({ translate }),
      visibility,
    });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(35);
    expect(translate).not.toHaveBeenCalled();

    const text = row.querySelector('[data-a-target="chat-message-text"]')!;
    text.dispatchEvent(new Event('pointerover', { bubbles: true }));
    await wait(30);
    expect(translate).toHaveBeenCalledTimes(1);

    // The model is not ready, so the job parks; the row leaves the viewport and the job is dropped.
    visibility.set(false);
    await wait(20);
    visibility.set(true);
    await wait(20);

    text.dispatchEvent(new Event('pointerover', { bubbles: true }));
    await wait(30);
    expect(translate).toHaveBeenCalledTimes(2);
    fixture.controller.stop();
  });

  it('resets visibility tracking and cancels old-channel work when the chat re-attaches', async () => {
    let resolveOld!: (value: { text: string; lang: string }) => void;
    const translate = vi.fn(
      () =>
        new Promise<{ text: string; lang: string }>((resolve) => {
          resolveOld = resolve;
        }),
    );
    const visibility = makeVisibility();
    const resetSpy = vi.spyOn(visibility.tracker, 'reset');
    const fixture = await setup({
      settings: { engine: 'ondevice' },
      local: makeLocal({ translate }),
      visibility,
    });

    const oldRow = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(30);
    expect(oldRow.querySelector('.cxe-line')).toBeNull();
    resetSpy.mockClear();

    // Channel switch: the old chat is removed and a new chat mounts elsewhere.
    document.body.innerHTML = '';
    mountChat([]);
    fixture.controller.tick();
    expect(resetSpy).toHaveBeenCalled();

    // A translation that was in flight for the old channel must not leak into the new chat.
    resolveOld({ text: 'EN:old', lang: 'es' });
    await wait(20);
    expect(document.querySelectorAll('.cxe-line').length).toBe(0);
    fixture.controller.stop();
  });

  it('removes the injected chat stylesheet when the controller stops', async () => {
    const fixture = await setup({ settings: { engine: 'ondevice' } });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(35);
    expect(row.querySelector('.cxe-line')).not.toBeNull();
    expect(document.getElementById('cxe-chat-style')).not.toBeNull();

    fixture.controller.stop();
    expect(document.getElementById('cxe-chat-style')).toBeNull();
  });

  it('rejects a refinement that garbles placeholders and shows the error in the popover', async () => {
    const sendMessage = vi.fn(async (message: unknown) => {
      if ((message as { type?: string }).type === 'cxe:llm.refine') {
        return { ok: true, en: 'bad ⟦9⟧', lang: 'es' };
      }
      return { ok: true, results: [] };
    });
    const fixture = await setup({
      settings: { engine: 'ondevice', llmProvider: 'deepseek' },
      secrets: { llmKey: 'k' },
      sendMessage,
    });
    const row = addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(35);

    row.querySelector('.cxe-perfect')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await wait(25);
    expect(fixture.ui.refine.states[fixture.ui.refine.states.length - 1]).toMatchObject({
      status: 'error',
      code: 'invalid-output',
    });
    fixture.controller.stop();
  });
});

describe('controller round-2 fixes', () => {
  const TEXT_ROW = (text: string) =>
    `<div class="chat-line__message" data-a-target="chat-line-message" data-user="maria"><div data-a-target="chat-line-message-body"><span class="text-fragment" data-a-target="chat-message-text">${text}</span></div></div>`;

  it('does not throw when the chat panel is removed while jobs are queued', async () => {
    const pending: Array<(value: { text: string; lang: string }) => void> = [];
    const fixture = await setup({
      settings: { engine: 'ondevice' },
      local: makeLocal({
        translate: () =>
          new Promise((resolve) => {
            pending.push(resolve);
          }),
      }),
      pipelineOptions: { concurrency: 1 },
    });

    addRow(LIVE_ROW_HTML);
    fixture.controller.tick();
    await wait(30);
    addRow(LIVE_ROW_HTML.replace('hola ', 'buenas ').replace('amigos', 'noches'));
    fixture.controller.tick();
    await wait(30);
    expect(pending).toHaveLength(1); // one in flight, one queued

    // Twitch tears the chat panel out of the page; the next finder tick detaches and drops the queue.
    document.body.innerHTML = '';
    expect(() => fixture.controller.tick()).not.toThrow();
    expect(fixture.controller.getStatus().pending).toBe(0);
    fixture.controller.stop();
  });

  it('forgets the AI context after an SPA navigation to another channel', async () => {
    const batches: Array<{ context?: string[] }> = [];
    const sendMessage = vi.fn(async (message: unknown) => {
      const msg = message as { type: string; items?: Array<{ id: string; text: string }>; context?: string[] };
      if (msg.type === 'cxe:llm.batch') {
        batches.push(msg);
        return {
          ok: true,
          results: msg.items!.map((item) => ({ id: item.id, ok: true, text: `AI:${item.text}`, lang: 'es' })),
        };
      }
      return { ok: true, results: [] };
    });
    const fixture = await setup({
      settings: { engine: 'perfect', llmProvider: 'deepseek' },
      secrets: { llmKey: 'k' },
      sendMessage,
      pipelineOptions: { perfectWindowMs: 5 },
    });

    try {
      window.history.pushState({}, '', '/channel-a');
      addRow(LIVE_ROW_HTML);
      fixture.controller.tick();
      await wait(50);
      expect(batches).toHaveLength(1);

      window.history.pushState({}, '', '/channel-b');
      const rowB = addRow(LIVE_ROW_HTML.replace('hola ', 'adios ').replace('amigos', 'todos'));
      await wait(60);
      expect(rowB.querySelector('.cxe-line')).not.toBeNull();
      expect(batches.length).toBeGreaterThanOrEqual(2);
      expect(batches[batches.length - 1]!.context ?? []).toEqual([]); // the old channel's lines are gone
    } finally {
      window.history.pushState({}, '', '/');
      fixture.controller.stop();
    }
  });

  it('re-watches and translates rows that survive a chat root swap', async () => {
    const translate = vi.fn(async (text: string) => {
      await wait(8);
      return { text: `EN:${text}`, lang: 'es' };
    });
    const fixture = await setup({
      settings: { engine: 'ondevice' },
      local: makeLocal({ translate }),
      pipelineOptions: { concurrency: 1 },
    });
    const row1 = addRow(LIVE_ROW_HTML);
    const row2 = addRow(LIVE_ROW_HTML.replace('hola ', 'buenas ').replace('amigos', 'noches'));
    const row3 = addRow(LIVE_ROW_HTML.replace('hola ', 'feliz ').replace('amigos', 'año'));
    fixture.controller.tick();
    await wait(5); // row1 in flight, rows 2 and 3 queued

    // Twitch re-renders the chat column: the same row elements end up under a new scroller.
    const oldHost = document.body.firstElementChild!;
    const host = mountChat([]);
    const container = host.querySelector('[data-test-selector="chat-scrollable-area__message-container"]')!;
    for (const row of [row1, row2, row3]) container.append(row);
    oldHost.remove();
    fixture.controller.tick();
    await wait(250);

    for (const row of [row1, row2, row3]) {
      expect(row.querySelector('.cxe-line'), 'surviving rows must be watched and queued again').not.toBeNull();
    }
    expect(translate.mock.calls.length).toBeGreaterThanOrEqual(3);
    fixture.controller.stop();
  });

  it('re-translates a hovered row evicted from a saturated queue once a slot frees', async () => {
    const translate = vi.fn(async (text: string) => {
      await wait(100);
      return { text: `EN:${text}`, lang: 'es' };
    });
    const fixture = await setup({
      settings: { engine: 'ondevice', displayMode: 'hover' },
      local: makeLocal({ translate }),
      pipelineOptions: { concurrency: 1, maxQueue: 1 },
    });
    const row1 = addRow(LIVE_ROW_HTML);
    const row2 = addRow(LIVE_ROW_HTML.replace('hola ', 'buenas ').replace('amigos', 'noches'));
    const row3 = addRow(LIVE_ROW_HTML.replace('hola ', 'feliz ').replace('amigos', 'año'));
    fixture.controller.tick();
    await wait(20);

    const hover = (row: Element) => row.dispatchEvent(new Event('pointerover', { bubbles: true }));
    hover(row1);
    await wait(20); // row1 translating (100 ms)
    hover(row2);
    await wait(20); // row2 waiting in the queue
    hover(row3);
    await wait(20); // row3 evicted row2 from the full queue
    expect(translate).toHaveBeenCalledTimes(1);

    await wait(500);
    for (const row of [row1, row2, row3]) {
      expect(row.querySelector('.cxe-line')).not.toBeNull();
    }
    fixture.controller.stop();
  });

  it('still upgrades a visible row with the AI after its perfect job was evicted', async () => {
    const resolvers = new Map<string, (value: { text: string; lang: string }) => void>();
    const translate = vi.fn(
      (text: string) =>
        new Promise<{ text: string; lang: string }>((resolve) => {
          resolvers.set(text, resolve);
        }),
    );
    const resolve = (text: string) => {
      const fn = resolvers.get(text);
      resolvers.delete(text);
      fn?.({ text: `EN:${text}`, lang: 'es' });
    };
    const batches: string[][] = [];
    const sendMessage = vi.fn(async (message: unknown) => {
      const msg = message as { type: string; items?: Array<{ id: string; text: string }> };
      if (msg.type === 'cxe:llm.batch') {
        batches.push(msg.items!.map((item) => item.text));
        return {
          ok: true,
          results: msg.items!.map((item) => ({ id: item.id, ok: true, text: `AI:${item.text}`, lang: 'es' })),
        };
      }
      return { ok: true, results: [] };
    });
    const fixture = await setup({
      settings: { engine: 'auto', perfectAuto: true, llmProvider: 'deepseek' },
      secrets: { llmKey: 'k' },
      local: makeLocal({ translate }),
      sendMessage,
      pipelineOptions: { maxQueue: 2, perfectWindowMs: 40 },
    });

    const rowA = addRow(TEXT_ROW('hola amigos'));
    fixture.controller.tick();
    await wait(25);
    expect(translate).toHaveBeenCalledTimes(1);

    const rowB = addRow(TEXT_ROW('buenos dias'));
    await wait(25);
    expect(translate).toHaveBeenCalledTimes(2);

    const rowC = addRow(TEXT_ROW('que tal'));
    await wait(25);

    resolve('hola amigos');
    await wait(40);
    resolve('buenos dias');
    await wait(80);
    resolve('que tal');
    await wait(200);

    const tier = (row: Element) => row.querySelector<HTMLElement>('.cxe-line')?.dataset.tier;
    expect(tier(rowA)).toBe('perfect');
    expect(tier(rowB)).toBe('perfect');
    expect(tier(rowC)).toBe('perfect');
    expect(batches.flat()).toEqual(expect.arrayContaining(['hola amigos', 'buenos dias', 'que tal']));
    fixture.controller.stop();
  });
});

describe('controller round-3 fixes', () => {
  const TEXT_ROW = (text: string) =>
    `<div class="chat-line__message" data-a-target="chat-line-message" data-user="maria"><div data-a-target="chat-line-message-body"><span class="text-fragment" data-a-target="chat-message-text">${text}</span></div></div>`;

  function batchSender(batches: Array<{ context?: string[]; items?: Array<{ id: string; text: string }> }>) {
    return vi.fn(async (message: unknown) => {
      const msg = message as { type: string; items?: Array<{ id: string; text: string }>; context?: string[] };
      if (msg.type === 'cxe:llm.batch') {
        batches.push(msg);
        return {
          ok: true,
          results: msg.items!.map((item) => ({ id: item.id, ok: true, text: `AI:${item.text}`, lang: 'es' })),
        };
      }
      return { ok: true, results: [] };
    });
  }

  it('keeps never-translated lines out of the AI context', async () => {
    const visible = new Map<Element, boolean>();
    const watchers = new Map<Element, Set<(value: boolean) => void>>();
    const tracker: VisibilityTracker = {
      visible: (el) => visible.get(el) ?? true,
      watch(el, callback) {
        let set = watchers.get(el);
        if (!set) {
          set = new Set();
          watchers.set(el, set);
        }
        set.add(callback);
        callback(visible.get(el) ?? true);
        return () => set!.delete(callback);
      },
      reset() {
        watchers.clear();
      },
      destroy() {
        watchers.clear();
      },
    };
    const setVisible = (el: Element, value: boolean) => {
      visible.set(el, value);
      for (const callback of [...(watchers.get(el) ?? [])]) callback(value);
    };
    const batches: Array<{ context?: string[] }> = [];
    const fixture = await setup({
      settings: { engine: 'perfect', llmProvider: 'deepseek', perfectContext: true },
      secrets: { llmKey: 'k' },
      sendMessage: batchSender(batches),
      visibility: { tracker, set: () => {} } as unknown as ReturnType<typeof makeVisibility>,
      pipelineOptions: { perfectWindowMs: 60 },
    });

    addRow(TEXT_ROW('primera linea'));
    fixture.controller.tick();
    await wait(150);

    const rowB = addRow(TEXT_ROW('linea perdida'));
    await wait(15); // still waiting in the batch window
    setVisible(rowB, false); // scrolls out before the batch fires -> dropped, never translated
    await wait(40);

    addRow(TEXT_ROW('tercera linea'));
    await wait(150);

    const last = batches[batches.length - 1]!;
    expect(last.context ?? []).toEqual(['primera linea']);
    expect(last.context ?? []).not.toContain('linea perdida');
    fixture.controller.stop();
  });

  it('keeps the last translated lines as context when rows leave the chat', async () => {
    const batches: Array<{ context?: string[] }> = [];
    const fixture = await setup({
      settings: { engine: 'perfect', llmProvider: 'deepseek', perfectContext: true },
      secrets: { llmKey: 'k' },
      sendMessage: batchSender(batches),
      pipelineOptions: { perfectWindowMs: 5 },
    });

    const rowA = addRow(TEXT_ROW('mensaje uno'));
    fixture.controller.tick();
    await wait(50);
    const rowB = addRow(TEXT_ROW('mensaje dos'));
    await wait(50);
    expect(batches[batches.length - 1]!.context ?? []).toEqual(['mensaje uno']);

    // Twitch's virtual list recycles rows one at a time; the channel never changes.
    rowA.remove();
    await wait(20);
    rowB.remove();
    await wait(20);

    addRow(TEXT_ROW('mensaje tres'));
    await wait(60);
    expect(batches[batches.length - 1]!.context ?? []).toEqual(['mensaje uno', 'mensaje dos']);
    fixture.controller.stop();
  });

  it('re-translates a visible duplicate row as soon as its shared task is dropped', async () => {
    const batches: Array<{ items?: Array<{ id: string; text: string }> }> = [];
    const fixture = await setup({
      settings: { engine: 'perfect', llmProvider: 'deepseek' },
      secrets: { llmKey: 'k' },
      sendMessage: batchSender(batches),
      pipelineOptions: { perfectWindowMs: 40 },
    });

    const row1 = addRow(TEXT_ROW('hola a todos'));
    fixture.controller.tick();
    await wait(10); // row1 waits in the perfect batching window

    const row2 = addRow(TEXT_ROW('hola a todos')); // identical text shares row1's task as a waiter
    await wait(10);

    row1.remove(); // the original message is deleted and its shared task is dropped
    await wait(150);

    expect(row2.querySelector('.cxe-line')).not.toBeNull();
    expect(batches.flatMap((batch) => batch.items ?? []).map((item) => item.text)).toEqual(['hola a todos']);
    fixture.controller.stop();
  });

  it('does not re-fire mention alerts or double-count stats when a chat root swap keeps rows', async () => {
    const fixture = await setup({
      settings: {
        engine: 'ondevice',
        mentionAlerts: true,
        mentionSound: true,
        mentionVisual: true,
        twitchLogin: 'juan',
      },
    });
    const row = addRow(LIVE_ROW_HTML); // maria mentions @juan
    fixture.controller.tick();
    await wait(60);
    expect(fixture.chime).toHaveBeenCalledTimes(1);
    expect(fixture.controller.getStatus().stats.translated).toBe(1);

    // Twitch re-renders the chat column: the same row element ends up under a new scroller.
    const oldHost = document.body.firstElementChild!;
    const host = mountChat([]);
    const container = host.querySelector('[data-test-selector="chat-scrollable-area__message-container"]')!;
    container.append(row);
    oldHost.remove();
    fixture.controller.tick();
    await wait(80);

    expect(row.querySelectorAll('.cxe-line').length).toBe(1);
    expect(fixture.chime).toHaveBeenCalledTimes(1);
    expect(fixture.controller.getStatus().stats.translated).toBe(1);
    fixture.controller.stop();
  });
});

describe('controller round-4 fixes', () => {
  const R4_ROW = (text: string) =>
    `<div class="chat-line__message" data-a-target="chat-line-message" data-user="maria"><div data-a-target="chat-line-message-body"><span class="text-fragment" data-a-target="chat-message-text">${text}</span></div></div>`;

  function aiSender(batches: Array<{ items?: Array<{ id: string; text: string }> }>) {
    return vi.fn(async (message: unknown) => {
      const msg = message as { type: string; items?: Array<{ id: string; text: string }> };
      if (msg.type === 'cxe:llm.batch') {
        batches.push(msg);
        return {
          ok: true,
          results: msg.items!.map((item) => ({ id: item.id, ok: true, text: `AI:${item.text}`, lang: 'es' })),
        };
      }
      return { ok: true, results: [] };
    });
  }

  it('re-queues the automatic AI upgrade when its row scrolls back into view', async () => {
    const batches: Array<{ items?: Array<{ id: string; text: string }> }> = [];
    const visibility = makeVisibility(true);
    const fixture = await setup({
      settings: { engine: 'ondevice', perfectAuto: true, llmProvider: 'deepseek' },
      secrets: { llmKey: 'k' },
      visibility,
      sendMessage: aiSender(batches),
      pipelineOptions: { perfectWindowMs: 400 },
    });

    const row = addRow(R4_ROW('hola a todos'));
    fixture.controller.tick();
    await wait(60);
    const tier = () => row.querySelector<HTMLElement>('.cxe-line')?.dataset.tier;
    expect(tier()).toBe('instant');
    expect(batches).toHaveLength(0); // the upgrade is waiting in the batch window

    visibility.set(false); // scrolls out: the queued upgrade job is dropped
    await wait(20);
    visibility.set(true); // scrolls back in: the upgrade is queued again
    await wait(500);

    expect(tier()).toBe('perfect');
    expect(batches.flatMap((batch) => batch.items ?? []).map((item) => item.text)).toEqual(['hola a todos']);
    fixture.controller.stop();
  });

  it('keeps the automatic AI upgrade when a chat root swap happens with another job in flight', async () => {
    const resolvers = new Map<string, (value: { text: string; lang: string }) => void>();
    const local = makeLocal({
      translate: (text: string) =>
        new Promise<{ text: string; lang: string }>((resolve) => {
          if (text === 'buenas noches') resolvers.set(text, resolve);
          else resolve({ text: `EN:${text}`, lang: 'es' });
        }),
    });
    const batches: Array<{ items?: Array<{ id: string; text: string }> }> = [];
    const fixture = await setup({
      settings: { engine: 'ondevice', perfectAuto: true, llmProvider: 'deepseek' },
      secrets: { llmKey: 'k' },
      local,
      sendMessage: aiSender(batches),
      pipelineOptions: { perfectWindowMs: 300, concurrency: 1 },
    });

    const row1 = addRow(R4_ROW('hola amigos'));
    const row2 = addRow(R4_ROW('buenas noches'));
    fixture.controller.tick();
    await wait(60); // row1: instant line landed, upgrade waiting; row2: instant in flight
    const tier = (row: Element) => row.querySelector<HTMLElement>('.cxe-line')?.dataset.tier;
    expect(tier(row1)).toBe('instant');

    const oldHost = document.body.firstElementChild!;
    const host = mountChat([]);
    const container = host.querySelector('[data-test-selector="chat-scrollable-area__message-container"]')!;
    for (const row of [row1, row2]) container.append(row);
    oldHost.remove();
    fixture.controller.tick();

    resolvers.get('buenas noches')?.({ text: 'EN:buenas noches', lang: 'es' });
    await wait(500);

    expect(tier(row1)).toBe('perfect');
    expect(tier(row2)).toBe('perfect');
    expect(batches.flatMap((batch) => batch.items ?? []).map((item) => item.text).sort()).toEqual([
      'buenas noches',
      'hola amigos',
    ]);
    expect(local.translate).toHaveBeenCalledTimes(2); // neither instant job ran twice
    fixture.controller.stop();
  });

  it('re-translates a hovered row when the chat root swaps while the pointer rests on it', async () => {
    const resolvers = new Map<string, (value: { text: string; lang: string }) => void>();
    const local = makeLocal({
      translate: (text: string) =>
        new Promise<{ text: string; lang: string }>((resolve) => {
          resolvers.set(text, resolve);
        }),
    });
    const fixture = await setup({
      settings: { engine: 'ondevice', displayMode: 'hover' },
      local,
      pipelineOptions: { concurrency: 1 },
    });

    const row1 = addRow(R4_ROW('primera linea'));
    const row2 = addRow(R4_ROW('segunda linea'));
    fixture.controller.tick();
    await wait(20);

    const hover = (row: Element) => row.dispatchEvent(new Event('pointerover', { bubbles: true }));
    hover(row1);
    await wait(20); // row1 in flight (concurrency 1)
    hover(row2);
    await wait(20); // row2 queued; its hover timer fired -> hovering = true

    const oldHost = document.body.firstElementChild!;
    const host = mountChat([]);
    const container = host.querySelector('[data-test-selector="chat-scrollable-area__message-container"]')!;
    for (const row of [row1, row2]) container.append(row);
    oldHost.remove();
    fixture.controller.tick();

    resolvers.get('primera linea')?.({ text: 'EN:primera', lang: 'es' });
    await wait(60); // row1 lands; the re-queued hover job for row2 takes the free slot

    expect(resolvers.has('segunda linea'), 'the hovered row must be translated again after the swap').toBe(true);
    resolvers.get('segunda linea')?.({ text: 'EN:segunda', lang: 'es' });
    await wait(30);
    expect(row2.querySelector('.cxe-line')!.textContent).toContain('EN:segunda');
    fixture.controller.stop();
  });
});

describe('controller round-5 fixes', () => {
  const R5_ROW = (text: string) =>
    `<div class="chat-line__message" data-a-target="chat-line-message" data-user="maria"><div data-a-target="chat-line-message-body"><span class="text-fragment" data-a-target="chat-message-text">${text}</span></div></div>`;

  it('explains a failed AI upgrade with a toast and does not re-issue it on viewport flips', async () => {
    const batches: string[][] = [];
    const sendMessage = vi.fn(async (message: unknown) => {
      const msg = message as { type: string; items?: Array<{ id: string; text: string }> };
      if (msg.type === 'cxe:llm.batch') {
        batches.push(msg.items!.map((item) => item.text));
        return {
          ok: true,
          results: msg.items!.map((item) => ({
            id: item.id,
            ok: false,
            error: { code: 'server', message: 'boom' },
          })),
        };
      }
      return { ok: true, results: [] };
    });
    const visibility = makeVisibility(true);
    const fixture = await setup({
      settings: { engine: 'ondevice', perfectAuto: true, llmProvider: 'deepseek' },
      secrets: { llmKey: 'k' },
      visibility,
      sendMessage,
      pipelineOptions: { perfectWindowMs: 5, baseBackoffMs: 5, maxBackoffMs: 10 },
    });

    const row = addRow(R5_ROW('hola a todos'));
    fixture.controller.tick();
    await wait(150); // the upgrade attempt fails after its single retry

    expect(row.querySelector<HTMLElement>('.cxe-line')!.dataset.tier).toBe('instant');
    expect(fixture.ui.toasts.some((toast) => (toast.text ?? '').includes('hiccup'))).toBe(true);
    expect(batches).toHaveLength(2); // initial attempt + one retry

    for (let i = 0; i < 3; i += 1) {
      visibility.set(false);
      await wait(10);
      visibility.set(true);
      await wait(30);
    }
    expect(batches).toHaveLength(2); // viewport flips do not re-issue the failed upgrade
    fixture.controller.stop();
  });

  it('does not re-issue an AI upgrade that came back unchanged on every viewport flip', async () => {
    const batches: string[][] = [];
    const sendMessage = vi.fn(async (message: unknown) => {
      const msg = message as { type: string; items?: Array<{ id: string; text: string }> };
      if (msg.type === 'cxe:llm.batch') {
        batches.push(msg.items!.map((item) => item.text));
        return {
          ok: true,
          results: msg.items!.map((item) => ({ id: item.id, ok: true, text: item.text, lang: 'en' })),
        };
      }
      return { ok: true, results: [] };
    });
    const visibility = makeVisibility(true);
    const fixture = await setup({
      settings: { engine: 'ondevice', perfectAuto: true, llmProvider: 'deepseek' },
      secrets: { llmKey: 'k' },
      visibility,
      sendMessage,
      pipelineOptions: { perfectWindowMs: 5 },
    });

    const row = addRow(R5_ROW('hola a todos'));
    fixture.controller.tick();
    await wait(80);
    expect(row.querySelector<HTMLElement>('.cxe-line')!.dataset.tier).toBe('instant');
    expect(batches).toHaveLength(1);

    for (let i = 0; i < 3; i += 1) {
      visibility.set(false);
      await wait(10);
      visibility.set(true);
      await wait(30);
    }
    expect(batches).toHaveLength(1);
    fixture.controller.stop();
  });
});

describe('controller round-6 fixes', () => {
  const R6_ROW = (text: string) =>
    `<div class="chat-line__message" data-a-target="chat-line-message" data-user="maria"><div data-a-target="chat-line-message-body"><span class="text-fragment" data-a-target="chat-message-text">${text}</span></div></div>`;

  function failingSender(batches: string[][]) {
    return vi.fn(async (message: unknown) => {
      const msg = message as { type: string; items?: Array<{ id: string; text: string }> };
      if (msg.type === 'cxe:llm.batch') {
        batches.push(msg.items!.map((item) => item.text));
        return {
          ok: true,
          results: msg.items!.map((item) => ({
            id: item.id,
            ok: false,
            error: { code: 'network', message: 'Could not reach the AI service' },
          })),
        };
      }
      return { ok: true, results: [] };
    });
  }

  it('does not promise a retry after the exhausted AI upgrade has given up', async () => {
    const batches: string[][] = [];
    const fixture = await setup({
      settings: { engine: 'ondevice', perfectAuto: true, llmProvider: 'deepseek' },
      secrets: { llmKey: 'k' },
      sendMessage: failingSender(batches),
      pipelineOptions: { perfectWindowMs: 5, baseBackoffMs: 5, maxBackoffMs: 10 },
    });

    addRow(R6_ROW('hola a todos'));
    fixture.controller.tick();
    await wait(160);

    const texts = fixture.ui.toasts.map((toast) => toast.text ?? '').join(' | ');
    expect(batches).toHaveLength(2); // initial attempt + the single pipeline retry
    expect(texts).toContain('hiccup');
    expect(texts.toLowerCase()).not.toContain('retrying');
    fixture.controller.stop();
  });

  it('does not poison a row when a perfect upgrade fails while the instant job is in flight', async () => {
    let resolveInstant!: (value: { text: string; lang: string }) => void;
    const local = makeLocal({
      translate: () =>
        new Promise((resolve) => {
          resolveInstant = resolve;
        }),
    });
    const batches: string[][] = [];
    const visibility = makeVisibility(true);
    const fixture = await setup({
      settings: { engine: 'ondevice', perfectAuto: true, llmProvider: 'deepseek' },
      secrets: { llmKey: 'k' },
      local,
      visibility,
      sendMessage: failingSender(batches),
      pipelineOptions: { perfectWindowMs: 5, maxAttempts: 1, concurrency: 2 },
    });

    const row = addRow(R6_ROW('hola a todos'));
    fixture.controller.tick();
    await wait(30); // the upgrade failed while the instant translation is still pending

    expect(batches).toHaveLength(1);
    expect(row.querySelector('.cxe-retry')).toBeNull();
    expect(fixture.controller.getStatus().stats.errors).toBe(0);
    expect(fixture.ui.toasts).toHaveLength(0);

    resolveInstant({ text: 'EN:hola a todos', lang: 'es' });
    await wait(80);

    const line = row.querySelector<HTMLElement>('.cxe-line')!;
    expect(line.dataset.tier).toBe('instant');
    expect(line.textContent).toContain('EN:hola a todos');
    expect(batches).toHaveLength(2); // the upgrade was queued again once the instant line landed
    expect(fixture.controller.getStatus().stats.errors).toBe(0);
    expect(row.querySelector('.cxe-retry')).toBeNull();
    fixture.controller.stop();
  });
});
