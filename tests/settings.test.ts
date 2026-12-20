import { beforeEach, describe, expect, it, vi } from 'vitest';

type Change = { oldValue?: unknown; newValue?: unknown };

function installChromeMock() {
  const data: Record<'sync' | 'local', Record<string, unknown>> = { sync: {}, local: {} };
  const listeners = new Set<(changes: Record<string, Change>, area: string) => void>();

  const area = (name: 'sync' | 'local') => ({
    async get(key?: string | string[] | Record<string, unknown> | null) {
      if (key == null) return { ...data[name] };
      const keys = Array.isArray(key) ? key : typeof key === 'string' ? [key] : Object.keys(key);
      const out: Record<string, unknown> = {};
      for (const k of keys) if (k in data[name]) out[k] = data[name][k];
      return out;
    },
    async set(items: Record<string, unknown>) {
      const changes: Record<string, Change> = {};
      for (const [k, v] of Object.entries(items)) {
        changes[k] = { oldValue: data[name][k], newValue: v };
        data[name][k] = v;
      }
      for (const listener of [...listeners]) listener(changes, name);
    },
  });

  (globalThis as unknown as { chrome: unknown }).chrome = {
    storage: {
      sync: area('sync'),
      local: area('local'),
      onChanged: {
        addListener: (cb: (changes: Record<string, Change>, area: string) => void) => listeners.add(cb),
        removeListener: (cb: (changes: Record<string, Change>, area: string) => void) => listeners.delete(cb),
      },
    },
  };
  return { data };
}

async function load() {
  vi.resetModules();
  return import('@/shared/settings');
}

describe('settings', () => {
  beforeEach(() => {
    installChromeMock();
  });

  it('exposes the defaults from the spec', async () => {
    const { DEFAULT_SETTINGS } = await load();
    expect(DEFAULT_SETTINGS).toMatchObject({
      enabled: true,
      displayMode: 'under',
      engine: 'auto',
      perfectAuto: false,
      perfectContext: true,
      skipCommands: true,
      mentionAlerts: true,
      mentionSound: true,
      mentionVisual: true,
      twitchLogin: '',
      mutedWords: [],
      onlyLanguages: [],
      theme: 'gx',
      textScale: 100,
      reduceMotion: false,
      cloudProvider: null,
      azureRegion: '',
      llmProvider: 'deepseek',
      llmModel: '',
    });
  });

  it('returns defaults from empty storage and merges saves into sync', async () => {
    const { getSettings, saveSettings } = await load();
    expect(await getSettings()).toMatchObject({ displayMode: 'under', enabled: true });
    await saveSettings({ displayMode: 'replace', mutedWords: ['bruh'] });
    const next = await getSettings();
    expect(next.displayMode).toBe('replace');
    expect(next.mutedWords).toEqual(['bruh']);
    expect(next.theme).toBe('gx');
  });

  it('normalizes invalid stored values', async () => {
    const mock = installChromeMock();
    mock.data.sync.settings = {
      displayMode: 'diagonal',
      engine: 'warp',
      textScale: 999,
      mutedWords: 'nope',
      enabled: 'yes',
    };
    const { getSettings } = await load();
    const s = await getSettings();
    expect(s.displayMode).toBe('under');
    expect(s.engine).toBe('auto');
    expect(s.textScale).toBe(125);
    expect(s.mutedWords).toEqual([]);
    expect(s.enabled).toBe(true);
  });

  it('normalizes mention settings', async () => {
    const mock = installChromeMock();
    mock.data.sync.settings = { twitchLogin: '  @@MysTicBlizard ', mentionSound: 'no' };
    const { getSettings } = await load();
    const s = await getSettings();
    expect(s.twitchLogin).toBe('mysticblizard');
    expect(s.mentionSound).toBe(true);
    expect(s.mentionAlerts).toBe(true);
  });

  it('keeps secrets in local storage, out of settings', async () => {
    const mock = installChromeMock();
    const { getSettings, getSecrets, saveSecrets, saveSettings } = await load();
    await saveSettings({ llmModel: 'deepseek-chat' });
    await saveSecrets({ llmKey: 'sk-test', cloudKey: 'deepl-test' });
    expect((await getSecrets()).llmKey).toBe('sk-test');
    expect(mock.data.local.secrets).toMatchObject({ llmKey: 'sk-test', cloudKey: 'deepl-test' });
    expect(JSON.stringify(await getSettings())).not.toContain('sk-test');
  });

  it('notifies settings subscribers and unsubscribes', async () => {
    const { onSettingsChanged, saveSettings } = await load();
    const seen: string[] = [];
    const off = onSettingsChanged((s) => seen.push(s.displayMode));
    await saveSettings({ displayMode: 'hover' });
    expect(seen).toEqual(['hover']);
    off();
    await saveSettings({ displayMode: 'replace' });
    expect(seen).toEqual(['hover']);
  });
});
