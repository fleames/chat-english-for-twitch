export type DisplayMode = 'under' | 'replace' | 'hover';
export type EngineChoice = 'auto' | 'ondevice' | 'cloud' | 'perfect';
export type ThemeChoice = 'gx' | 'clean' | 'amoled';
export type CloudProviderId = 'deepl' | 'google' | 'azure';
export type LlmProviderId = 'openai' | 'deepseek' | 'anthropic' | 'gemini' | 'ollama';

export interface Settings {
  enabled: boolean;
  displayMode: DisplayMode;
  engine: EngineChoice;
  perfectAuto: boolean;
  perfectContext: boolean;
  skipCommands: boolean;
  /** Small chime + on-page notice when someone @mentions the signed-in user. */
  mentionAlerts: boolean;
  mentionSound: boolean;
  mentionVisual: boolean;
  /** Twitch login to watch for; auto-detected on Twitch and filled in when empty. */
  twitchLogin: string;
  mutedWords: string[];
  onlyLanguages: string[];
  theme: ThemeChoice;
  textScale: number;
  reduceMotion: boolean;
  cloudProvider: CloudProviderId | null;
  azureRegion: string;
  llmProvider: LlmProviderId;
  llmModel: string;
}

export interface Secrets {
  cloudKey?: string;
  llmKey?: string;
}

const SETTINGS_KEY = 'settings';
const SECRETS_KEY = 'secrets';

export const DEFAULT_SETTINGS: Settings = {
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
};

const DISPLAY_MODES: readonly DisplayMode[] = ['under', 'replace', 'hover'];
const ENGINES: readonly EngineChoice[] = ['auto', 'ondevice', 'cloud', 'perfect'];
const THEMES: readonly ThemeChoice[] = ['gx', 'clean', 'amoled'];
const CLOUD_PROVIDERS: readonly CloudProviderId[] = ['deepl', 'google', 'azure'];
const LLM_PROVIDERS: readonly LlmProviderId[] = ['openai', 'deepseek', 'anthropic', 'gemini', 'ollama'];

type Change = { oldValue?: unknown; newValue?: unknown };

interface StorageArea {
  get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

interface StorageLike {
  sync?: StorageArea;
  local?: StorageArea;
  onChanged?: {
    addListener(cb: (changes: Record<string, Change>, areaName: string) => void): void;
    removeListener(cb: (changes: Record<string, Change>, areaName: string) => void): void;
  };
}

function storageApi(): StorageLike | undefined {
  const g = globalThis as unknown as { chrome?: { storage?: StorageLike }; browser?: { storage?: StorageLike } };
  return g.chrome?.storage ?? g.browser?.storage;
}

// In-memory fallback for pages without extension APIs (tests, harnesses).
const memory: Record<'sync' | 'local', Record<string, unknown>> = { sync: {}, local: {} };
const memoryListeners = new Set<(changes: Record<string, Change>, areaName: string) => void>();

async function readKey(areaName: 'sync' | 'local', key: string): Promise<unknown> {
  const area = storageApi()?.[areaName];
  if (area) return (await area.get(key))[key];
  return memory[areaName][key];
}

async function writeKey(areaName: 'sync' | 'local', key: string, value: unknown): Promise<void> {
  const api = storageApi();
  const area = api?.[areaName];
  if (area) {
    await area.set({ [key]: value });
    return;
  }
  const oldValue = memory[areaName][key];
  memory[areaName][key] = value;
  for (const listener of [...memoryListeners]) {
    listener({ [key]: { oldValue, newValue: value } }, areaName);
  }
}

function pickEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function stringList(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return [...fallback];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function normalizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  const scale = Number(r.textScale);
  const cloudProvider =
    r.cloudProvider === null || r.cloudProvider === undefined || r.cloudProvider === ''
      ? null
      : pickEnum(r.cloudProvider, CLOUD_PROVIDERS, null as unknown as CloudProviderId);

  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : d.enabled,
    displayMode: pickEnum(r.displayMode, DISPLAY_MODES, d.displayMode),
    engine: pickEnum(r.engine, ENGINES, d.engine),
    perfectAuto: typeof r.perfectAuto === 'boolean' ? r.perfectAuto : d.perfectAuto,
    perfectContext: typeof r.perfectContext === 'boolean' ? r.perfectContext : d.perfectContext,
    skipCommands: typeof r.skipCommands === 'boolean' ? r.skipCommands : d.skipCommands,
    mentionAlerts: typeof r.mentionAlerts === 'boolean' ? r.mentionAlerts : d.mentionAlerts,
    mentionSound: typeof r.mentionSound === 'boolean' ? r.mentionSound : d.mentionSound,
    mentionVisual: typeof r.mentionVisual === 'boolean' ? r.mentionVisual : d.mentionVisual,
    twitchLogin:
      typeof r.twitchLogin === 'string'
        ? r.twitchLogin.trim().replace(/^@+/, '').toLowerCase().slice(0, 32)
        : d.twitchLogin,
    mutedWords: stringList(r.mutedWords, d.mutedWords),
    onlyLanguages: stringList(r.onlyLanguages, d.onlyLanguages).map((code) => code.toLowerCase()),
    theme: pickEnum(r.theme, THEMES, d.theme),
    textScale: Number.isFinite(scale) ? Math.min(125, Math.max(85, Math.round(scale))) : d.textScale,
    reduceMotion: typeof r.reduceMotion === 'boolean' ? r.reduceMotion : d.reduceMotion,
    cloudProvider,
    azureRegion: typeof r.azureRegion === 'string' ? r.azureRegion.trim() : d.azureRegion,
    llmProvider: pickEnum(r.llmProvider, LLM_PROVIDERS, d.llmProvider),
    llmModel: typeof r.llmModel === 'string' ? r.llmModel.trim() : d.llmModel,
  };
}

export function normalizeSecrets(raw: unknown): Secrets {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: Secrets = {};
  if (typeof r.cloudKey === 'string' && r.cloudKey.trim()) out.cloudKey = r.cloudKey.trim();
  if (typeof r.llmKey === 'string' && r.llmKey.trim()) out.llmKey = r.llmKey.trim();
  return out;
}

export async function getSettings(): Promise<Settings> {
  return normalizeSettings(await readKey('sync', SETTINGS_KEY));
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = normalizeSettings({ ...(await getSettings()), ...patch });
  await writeKey('sync', SETTINGS_KEY, next);
  return next;
}

export function onSettingsChanged(callback: (settings: Settings) => void): () => void {
  const handler = (changes: Record<string, Change>, areaName: string) => {
    if (areaName !== 'sync' || !(SETTINGS_KEY in changes)) return;
    callback(normalizeSettings(changes[SETTINGS_KEY]?.newValue));
  };
  const onChanged = storageApi()?.onChanged;
  if (onChanged) {
    onChanged.addListener(handler);
    return () => onChanged.removeListener(handler);
  }
  memoryListeners.add(handler);
  return () => memoryListeners.delete(handler);
}

export async function getSecrets(): Promise<Secrets> {
  return normalizeSecrets(await readKey('local', SECRETS_KEY));
}

export async function saveSecrets(patch: Partial<Secrets>): Promise<Secrets> {
  const current = await getSecrets();
  const merged: Record<string, unknown> = { ...current, ...patch };
  const next = normalizeSecrets(merged);
  await writeKey('local', SECRETS_KEY, next);
  return next;
}
