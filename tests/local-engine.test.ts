import { describe, expect, it, vi } from 'vitest';
import {
  ModelNotReadyError,
  UnsupportedError,
  createLocalEngine,
  type AiRoot,
  type Availability,
  type BuiltinLanguageDetector,
  type BuiltinTranslator,
} from '@/content/engine-local';

interface FakeState {
  availability: Availability;
  detectorAvailability: Availability;
  allowCreate: boolean;
  createCalls: Array<Record<string, unknown>>;
  detectorCreateCalls: Array<Record<string, unknown>>;
  translateCalls: string[];
  detectCalls: string[];
  nextCreate: null | (() => Promise<unknown>);
}

function createFakes() {
  const state: FakeState = {
    availability: 'available',
    detectorAvailability: 'available',
    allowCreate: true,
    createCalls: [],
    detectorCreateCalls: [],
    translateCalls: [],
    detectCalls: [],
    nextCreate: null,
  };

  const Translator: BuiltinTranslator = {
    async availability() {
      return state.availability;
    },
    create(options) {
      state.createCalls.push(options as unknown as Record<string, unknown>);
      if (state.nextCreate) {
        const next = state.nextCreate;
        state.nextCreate = null;
        return next() as ReturnType<BuiltinTranslator['create']>;
      }
      if (!state.allowCreate) {
        return Promise.reject(Object.assign(new Error('needs gesture'), { name: 'NotAllowedError' }));
      }
      return Promise.resolve({
        async translate(text: string) {
          state.translateCalls.push(text);
          return `EN:${text}`;
        },
        destroy() {},
      });
    },
  };

  const LanguageDetector: BuiltinLanguageDetector = {
    async availability() {
      return state.detectorAvailability;
    },
    create() {
      state.detectorCreateCalls.push({});
      if (!state.allowCreate) {
        return Promise.reject(Object.assign(new Error('needs gesture'), { name: 'NotAllowedError' }));
      }
      return Promise.resolve({
        async detect(text: string) {
          state.detectCalls.push(text);
          return [{ detectedLanguage: 'es', confidence: 0.93 }];
        },
        destroy() {},
      });
    },
  };

  const root: AiRoot = { Translator, LanguageDetector };
  return { state, root };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
}

describe('on-device engine', () => {
  it('reports support from the injected root', () => {
    const { root } = createFakes();
    const engine = createLocalEngine(root);
    expect(engine.isSupported()).toBe(true);
    expect(engine.detectorSupported()).toBe(true);
    expect(engine.status().supported).toBe(true);

    const bare = createLocalEngine({});
    expect(bare.isSupported()).toBe(false);
    expect(bare.status().supported).toBe(false);
  });

  it('creates a translator once and translates through it', async () => {
    const { state, root } = createFakes();
    const engine = createLocalEngine(root);
    expect(await engine.translate('hola', 'es')).toEqual({ text: 'EN:hola', lang: 'es' });
    expect(await engine.translate('adios', 'es')).toEqual({ text: 'EN:adios', lang: 'es' });
    expect(state.createCalls).toHaveLength(1);
    expect(state.createCalls[0]).toMatchObject({ sourceLanguage: 'es', targetLanguage: 'en' });
    expect(state.translateCalls).toEqual(['hola', 'adios']);
  });

  it('parks a pair that needs a gesture, then creates synchronously on gesture()', async () => {
    const { state, root } = createFakes();
    state.availability = 'downloadable';
    state.allowCreate = true;
    const engine = createLocalEngine(root);

    await expect(engine.translate('hola', 'es')).rejects.toBeInstanceOf(ModelNotReadyError);
    expect(state.createCalls).toHaveLength(0);
    expect(engine.status().needsGesture).toBe('es');
    expect(engine.status().slots.find((slot) => slot.key === 'tr:es:en')?.state).toBe('needs-gesture');

    engine.gesture();
    expect(state.createCalls).toHaveLength(1); // called synchronously inside gesture()
    await flush();

    expect(engine.status().slots.find((slot) => slot.key === 'tr:es:en')?.state).toBe('ready');
    expect(engine.status().hasReady).toBe(true);
    expect(engine.status().needsGesture).toBeNull();
    expect(await engine.translate('hola', 'es')).toEqual({ text: 'EN:hola', lang: 'es' });
    expect(state.createCalls).toHaveLength(1);
  });

  it('surfaces download progress through status', async () => {
    const { state, root } = createFakes();
    const pending = deferred<{ translate: (text: string) => Promise<string>; destroy: () => void }>();
    state.nextCreate = () => pending.promise;
    const engine = createLocalEngine(root);
    const onStatus = vi.fn();
    engine.onStatus(onStatus);

    const call = engine.translate('hola', 'es');
    await flush();
    expect(state.createCalls).toHaveLength(1);
    expect(engine.status().slots.find((slot) => slot.key === 'tr:es:en')?.state).toBe('creating');

    const target = new EventTarget();
    (state.createCalls[0] as { monitor?: (monitor: EventTarget) => void }).monitor?.(target);
    const event = new Event('downloadprogress') as Event & { loaded?: number };
    event.loaded = 0.4;
    target.dispatchEvent(event);

    expect(engine.status().slots.find((slot) => slot.key === 'tr:es:en')?.progress).toBe(0.4);
    expect(engine.status().downloading).toBe(true);
    expect(onStatus).toHaveBeenCalled();

    pending.resolve({ async translate() { return 'EN'; }, destroy() {} });
    await expect(call).resolves.toEqual({ text: 'EN', lang: 'es' });
    expect(engine.status().downloading).toBe(false);
  });

  it('reports an unsupported pair as UnsupportedError', async () => {
    const { state, root } = createFakes();
    state.availability = 'unavailable';
    const engine = createLocalEngine(root);
    await expect(engine.translate('hola', 'es')).rejects.toBeInstanceOf(UnsupportedError);
    expect(engine.status().slots.find((slot) => slot.key === 'tr:es:en')?.state).toBe('unsupported');
  });

  it('maps Chinese variants and rejects romanized or unknown source languages', async () => {
    const { state, root } = createFakes();
    const engine = createLocalEngine(root);
    await engine.translate('你好', 'zh-Hant');
    expect(state.createCalls[0]).toMatchObject({ sourceLanguage: 'zh-Hant', targetLanguage: 'en' });

    await expect(engine.translate('namaste', 'hi-Latn')).rejects.toBeInstanceOf(UnsupportedError);
    await expect(engine.translate('hello', 'en')).rejects.toBeInstanceOf(UnsupportedError);
    await expect(engine.translate('hello', null)).rejects.toBeInstanceOf(UnsupportedError);
    expect(state.createCalls).toHaveLength(1);
  });

  it('detects language through LanguageDetector and tolerates its absence', async () => {
    const { state, root } = createFakes();
    const engine = createLocalEngine(root);
    expect(await engine.detect('hola amigos')).toEqual({ lang: 'es', confidence: 0.93 });
    expect(state.detectCalls).toEqual(['hola amigos']);
    expect(engine.status().slots.find((slot) => slot.key === 'det:auto')?.state).toBe('ready');

    const noDetector = createLocalEngine({ Translator: root.Translator });
    expect(noDetector.detectorSupported()).toBe(false);
    expect(await noDetector.detect('hola amigos')).toBeNull();
  });

  it('returns null instead of throwing when detection needs a gesture', async () => {
    const { state, root } = createFakes();
    state.detectorAvailability = 'downloadable';
    const engine = createLocalEngine(root);
    expect(await engine.detect('hola amigos')).toBeNull();
    expect(engine.status().slots.find((slot) => slot.key === 'det:auto')?.state).toBe('needs-gesture');
  });

  it('rebuilds a translator session after three consecutive failures', async () => {
    const { state, root } = createFakes();
    let failures = 0;
    root.Translator!.create = (options) => {
      state.createCalls.push(options as unknown as Record<string, unknown>);
      return Promise.resolve({
        async translate(text: string) {
          failures += 1;
          if (failures <= 3) throw Object.assign(new Error('flaky'), { name: 'OperationError' });
          return `EN:${text}`;
        },
        destroy() {},
      });
    };
    const engine = createLocalEngine(root);
    await expect(engine.translate('hola', 'es')).rejects.toThrow('flaky');
    await expect(engine.translate('hola', 'es')).rejects.toThrow('flaky');
    await expect(engine.translate('hola', 'es')).rejects.toThrow('flaky');
    expect(state.createCalls).toHaveLength(1);
    await expect(engine.translate('hola', 'es')).resolves.toEqual({ text: 'EN:hola', lang: 'es' });
    expect(state.createCalls).toHaveLength(2);
  });

  it('emits status changes and stops after destroy', async () => {
    const { root } = createFakes();
    const engine = createLocalEngine(root);
    const seen: string[] = [];
    const off = engine.onStatus((status) => seen.push(status.slots.map((s) => s.state).join(',') || 'empty'));
    await engine.translate('hola', 'es');
    expect(seen.length).toBeGreaterThan(0);
    off();
    engine.destroy();
    expect(engine.status().supported).toBe(false);
    await expect(engine.translate('hola', 'es')).rejects.toBeInstanceOf(UnsupportedError);
  });

  it('probes whether any translation pair is usable', async () => {
    const make = (value: Availability) =>
      createLocalEngine({
        Translator: {
          availability: async () => value,
          create: async () => ({ translate: async (text: string) => text }),
        },
      });
    await expect(make('available').available()).resolves.toBe(true);
    await expect(make('downloadable').available()).resolves.toBe(true);
    await expect(make('unavailable').available()).resolves.toBe(false);
    await expect(createLocalEngine({}).available()).resolves.toBe(false);
  });

  it('treats a rejecting availability probe as unavailable', async () => {
    const engine = createLocalEngine({
      Translator: {
        availability: async () => {
          throw undefined;
        },
        create: async () => ({ translate: async (text: string) => text }),
      },
    });
    await expect(engine.available()).resolves.toBe(false);
  });
});
