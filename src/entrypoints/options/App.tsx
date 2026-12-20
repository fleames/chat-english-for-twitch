import { useEffect, useMemo, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { Button, Chip, Segmented, Toggle } from '@/shared/components';
import {
  AlertIcon,
  BoltIcon,
  CloudIcon,
  CopyIcon,
  EyeIcon,
  KeyIcon,
  SparkleIcon,
} from '@/shared/icons';
import { CLOUD_PROVIDERS, LLM_PROVIDERS } from '@/shared/providers';
import {
  DEFAULT_SETTINGS,
  getSecrets,
  getSettings,
  onSettingsChanged,
  saveSecrets,
  saveSettings,
  type CloudProviderId,
  type DisplayMode,
  type LlmProviderId,
  type Secrets,
  type Settings,
  type ThemeChoice,
} from '@/shared/settings';

interface TestState {
  kind: 'info' | 'ok' | 'err';
  text: string;
  code?: string;
}

const DISPLAY_OPTIONS: Array<{ value: DisplayMode; label: string }> = [
  { value: 'under', label: 'Under' },
  { value: 'replace', label: 'Replace' },
  { value: 'hover', label: 'Hover' },
];

const THEMES: Array<{ value: ThemeChoice; label: string }> = [
  { value: 'gx', label: 'GX Neon' },
  { value: 'clean', label: 'Clean Light' },
  { value: 'amoled', label: 'AMOLED' },
];

const CLOUD_IDS = Object.keys(CLOUD_PROVIDERS) as CloudProviderId[];
const LLM_IDS = Object.keys(LLM_PROVIDERS) as LlmProviderId[];

interface TranslatorProbe {
  create?: unknown;
  availability?: (options: { sourceLanguage: string; targetLanguage: string }) => Promise<string>;
}

/** Opera exposes the Translator API even when no language pack is usable; ask before saying "ready". */
async function probeLocalTranslator(): Promise<boolean> {
  const translator = (globalThis as { Translator?: TranslatorProbe }).Translator;
  if (!translator || typeof translator.create !== 'function') return false;
  if (typeof translator.availability !== 'function') return true;
  try {
    const values = await Promise.all([
      translator.availability({ sourceLanguage: 'es', targetLanguage: 'en' }).catch(() => 'unavailable'),
      translator.availability({ sourceLanguage: 'fr', targetLanguage: 'en' }).catch(() => 'unavailable'),
    ]);
    return values.some(
      (value) => value === 'available' || value === 'downloadable' || value === 'downloading',
    );
  } catch {
    return false;
  }
}

export default function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [secrets, setSecrets] = useState<Secrets>({});
  const [localSupported, setLocalSupported] = useState(false);

  const [cloudProvider, setCloudProvider] = useState<CloudProviderId | ''>('');
  const [cloudKey, setCloudKey] = useState('');
  const [azureRegion, setAzureRegion] = useState('');
  const [llmProvider, setLlmProvider] = useState<LlmProviderId>('deepseek');
  const [llmModel, setLlmModel] = useState('');
  const [llmKey, setLlmKey] = useState('');
  const [cloudState, setCloudState] = useState<TestState | null>(null);
  const [llmState, setLlmState] = useState<TestState | null>(null);
  const [llmNeedsPermission, setLlmNeedsPermission] = useState(false);
  const [busy, setBusy] = useState<'cloud' | 'llm' | null>(null);
  const [mutedText, setMutedText] = useState('');
  const [onlyText, setOnlyText] = useState('');
  const [loginText, setLoginText] = useState('');
  const [privacyNote, setPrivacyNote] = useState('');
  const [flash, setFlash] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function showFlash(kind: 'ok' | 'err' | 'info', text: string): void {
    setFlash({ kind, text });
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 3200);
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [loadedSettings, loadedSecrets] = await Promise.all([getSettings(), getSecrets()]);
      if (cancelled) return;
      setSettings(loadedSettings);
      setSecrets(loadedSecrets);
      setCloudProvider(loadedSettings.cloudProvider ?? '');
      setCloudKey(loadedSecrets.cloudKey ?? '');
      setAzureRegion(loadedSettings.azureRegion);
      setLlmProvider(loadedSettings.llmProvider);
      setLlmModel(loadedSettings.llmModel || LLM_PROVIDERS[loadedSettings.llmProvider].defaultModel);
      setLlmKey(loadedSecrets.llmKey ?? '');
      setMutedText(loadedSettings.mutedWords.join(', '));
      setOnlyText(loadedSettings.onlyLanguages.join(', '));
    })();

    void probeLocalTranslator().then((supported) => {
      if (!cancelled) setLocalSupported(supported);
    });

    const off = onSettingsChanged((next) => setSettings(next));
    const onStorage = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && 'secrets' in changes) void getSecrets().then(setSecrets);
    };
    browser.storage.onChanged.addListener(onStorage);
    return () => {
      cancelled = true;
      off();
      browser.storage.onChanged.removeListener(onStorage);
      if (flashTimer.current) clearTimeout(flashTimer.current);
    };
  }, []);

  useEffect(() => {
    if (settings) document.documentElement.dataset.theme = settings.theme;
  }, [settings?.theme]);

  useEffect(() => {
    if (settings) setLoginText(settings.twitchLogin);
  }, [settings?.twitchLogin]);

  const hasCloud = !!settings?.cloudProvider && !!secrets.cloudKey;
  const hasLlm = useMemo(
    () =>
      !!settings &&
      (!!secrets.llmKey || LLM_PROVIDERS[settings.llmProvider]?.keyless === true),
    [settings, secrets],
  );

  if (!settings) return <div className="opt-bg" />;

  const version = browser.runtime.getManifest().version;
  const banner = localSupported
    ? {
        tone: 'ok' as const,
        title: 'On-device translator ready',
        text: 'Messages are translated locally — nothing leaves your computer. You can still add a cloud or AI key for higher quality.',
      }
    : hasCloud || hasLlm
      ? {
          tone: 'ok' as const,
          title: 'Engine connected',
          text: hasCloud
            ? 'Cloud translation is connected. On-device translation switches on whenever Opera Web AI is enabled.'
            : 'Perfect English is connected. On-device translation switches on whenever Opera Web AI is enabled.',
        }
      : {
          tone: 'warn' as const,
          title: 'No engine ready yet',
          text: 'Turn on Opera Web AI for free, private on-device translation — or add a cloud or AI key below. Chat translates automatically once an engine is ready.',
        };

  const llmMeta = LLM_PROVIDERS[llmProvider];

  async function update(patch: Partial<Settings>): Promise<Settings | null> {
    try {
      const next = await saveSettings(patch);
      setSettings(next);
      return next;
    } catch {
      showFlash('err', 'Could not save settings');
      return null;
    }
  }

  async function ensureOrigins(origins: string[]): Promise<boolean> {
    try {
      const granted = await browser.permissions.request({ origins });
      if (granted) return true;
    } catch {
      // fall back to checking what is already granted
    }
    try {
      return await browser.permissions.contains({ origins });
    } catch {
      return false;
    }
  }

  async function runTest(target: 'cloud' | 'llm'): Promise<TestState> {
    try {
      const res = (await browser.runtime.sendMessage({ type: 'cxe:test', target })) as {
        ok?: boolean;
        status?: number;
        detail?: string;
        preview?: string;
        latencyMs?: number;
        code?: string;
      };
      if (res?.ok) {
        return {
          kind: 'ok',
          text: `Connected · ${res.latencyMs ?? 0} ms${res.preview ? ` · “${res.preview}”` : ''}`,
        };
      }
      const prefix = res?.status ? `HTTP ${res.status} · ` : '';
      return { kind: 'err', text: `${prefix}${res?.detail ?? 'Connection failed'}`, code: res?.code };
    } catch {
      return { kind: 'err', text: 'Could not run the test — reload the extension and try again.' };
    }
  }

  async function saveCloud(): Promise<void> {
    if (!cloudProvider) {
      setCloudState({ kind: 'err', text: 'Choose a cloud provider first.' });
      return;
    }
    const meta = CLOUD_PROVIDERS[cloudProvider];
    setBusy('cloud');
    setCloudState({ kind: 'info', text: 'Requesting permission…' });

    // permissions.request must run inside the click gesture, before any other await.
    const granted = await ensureOrigins(meta.origins);
    if (!granted) {
      setCloudState({ kind: 'err', text: 'Permission to contact the provider was denied.' });
      setBusy(null);
      return;
    }
    if (!cloudKey.trim()) {
      setCloudState({ kind: 'err', text: 'Paste your API key first.' });
      setBusy(null);
      return;
    }

    await saveSecrets({ cloudKey: cloudKey.trim() });
    await update({ cloudProvider, azureRegion: azureRegion.trim() });
    setCloudState({ kind: 'info', text: 'Testing connection…' });
    const result = await runTest('cloud');
    setCloudState(result);
    setBusy(null);
    if (result.kind === 'ok') showFlash('ok', `${meta.label} connected`);
  }

  async function saveLlm(): Promise<void> {
    const meta = LLM_PROVIDERS[llmProvider];
    setBusy('llm');
    setLlmNeedsPermission(false);
    setLlmState({ kind: 'info', text: meta.keyless ? 'Checking Ollama…' : 'Testing connection…' });

    if (!meta.keyless && !llmKey.trim()) {
      setLlmState({ kind: 'err', text: 'Paste your API key first.' });
      setBusy(null);
      return;
    }

    const model = llmModel.trim() || meta.defaultModel;
    await saveSecrets({ llmKey: llmKey.trim() });
    await update({ llmProvider, llmModel: model });
    setLlmModel(model);
    const result = await runTest('llm');
    setLlmState(result);
    setBusy(null);
    if (result.kind === 'ok') {
      showFlash('ok', `${meta.label} connected`);
    } else if (result.code === 'network') {
      // Some providers (or offline hosts) block browser CORS; those need the optional host permission.
      setLlmNeedsPermission(true);
    }
  }

  async function grantLlmNetwork(): Promise<void> {
    const meta = LLM_PROVIDERS[llmProvider];
    setBusy('llm');
    setLlmState({ kind: 'info', text: 'Requesting network permission…' });
    // permissions.request must be the first await in this click handler.
    const granted = await ensureOrigins([meta.origin]);
    if (!granted) {
      setLlmState({ kind: 'err', text: 'Network permission was denied.' });
      setBusy(null);
      return;
    }
    setLlmNeedsPermission(false);
    setLlmState({ kind: 'info', text: 'Testing connection…' });
    const result = await runTest('llm');
    setLlmState(result);
    setBusy(null);
    if (result.kind === 'ok') showFlash('ok', `${meta.label} connected`);
  }

  async function saveMuted(): Promise<void> {
    const words = mutedText
      .split(',')
      .map((word) => word.trim())
      .filter(Boolean);
    if (words.join('\u0001') === settings!.mutedWords.join('\u0001')) return;
    await update({ mutedWords: words });
  }

  async function saveOnly(): Promise<void> {
    const langs = onlyText
      .toLowerCase()
      .split(/[,\s]+/)
      .map((word) => word.trim())
      .filter(Boolean);
    if (langs.join('\u0001') === settings!.onlyLanguages.join('\u0001')) return;
    await update({ onlyLanguages: langs });
  }

  async function saveLogin(): Promise<void> {
    const login = loginText.trim().replace(/^@+/, '').toLowerCase();
    if (login !== loginText) setLoginText(login);
    if (login === settings!.twitchLogin) return;
    await update({ twitchLogin: login });
  }

  async function clearCache(): Promise<void> {
    try {
      const tabs = await browser.tabs.query({ url: 'https://www.twitch.tv/*' });
      let cleared = 0;
      for (const tab of tabs) {
        if (typeof tab.id !== 'number') continue;
        try {
          await browser.tabs.sendMessage(tab.id, { type: 'cxe:clearCache' });
          cleared += 1;
        } catch {
          // The tab may not have the content script loaded.
        }
      }
      setPrivacyNote(
        cleared === 0
          ? 'No connected Twitch tabs — translations are cached per tab and clear on reload anyway.'
          : `Cleared the in-memory translation cache in ${cleared} Twitch tab${cleared === 1 ? '' : 's'}.`,
      );
    } catch {
      setPrivacyNote('Could not reach the Twitch tabs.');
    }
  }

  async function copyDiagnostics(): Promise<void> {
    const diagnostics = {
      extension: 'Chat English for Twitch',
      version,
      generatedAt: new Date().toISOString(),
      userAgent: navigator.userAgent,
      onDeviceApi: localSupported,
      settings: {
        engine: settings!.engine,
        displayMode: settings!.displayMode,
        perfectAuto: settings!.perfectAuto,
        perfectContext: settings!.perfectContext,
        skipCommands: settings!.skipCommands,
        mutedWordCount: settings!.mutedWords.length,
        onlyLanguageCount: settings!.onlyLanguages.length,
        theme: settings!.theme,
        textScale: settings!.textScale,
        reduceMotion: settings!.reduceMotion,
        cloudProvider: settings!.cloudProvider,
        azureRegionSet: Boolean(settings!.azureRegion),
        llmProvider: settings!.llmProvider,
        llmModel: settings!.llmModel,
      },
      keys: { cloudKey: Boolean(secrets.cloudKey), llmKey: Boolean(secrets.llmKey) },
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(diagnostics, null, 2));
      setPrivacyNote(
        'Diagnostics copied — settings, engine names and key presence only. No chat text, channel names or keys.',
      );
      showFlash('ok', 'Diagnostics copied');
    } catch {
      showFlash('err', 'Clipboard permission was denied');
    }
  }

  async function resetEverything(): Promise<void> {
    if (!window.confirm('Reset every Chat English setting and remove saved API keys?')) return;
    const defaults = await saveSettings(DEFAULT_SETTINGS);
    const emptySecrets = await saveSecrets({ cloudKey: '', llmKey: '' });
    setSettings(defaults);
    setSecrets(emptySecrets);
    setCloudProvider('');
    setCloudKey('');
    setAzureRegion('');
    setLlmProvider(defaults.llmProvider);
    setLlmModel(LLM_PROVIDERS[defaults.llmProvider].defaultModel);
    setLlmKey('');
    setMutedText('');
    setOnlyText('');
    setLoginText('');
    setCloudState(null);
    setLlmState(null);
    setLlmNeedsPermission(false);
    showFlash('ok', 'Settings reset');
  }

  async function recheckOnDevice(): Promise<void> {
    const supported = await probeLocalTranslator();
    setLocalSupported(supported);
    showFlash(
      supported ? 'ok' : 'info',
      supported ? 'On-device translator is available' : 'On-device translator is still unavailable',
    );
  }

  return (
    <div className="opt-bg">
      <div className="opt-shell">
        <header className="opt-head">
          <img src="/icon/128.png" alt="" />
          <div className="min-w-0 flex-1">
            <div className="opt-title">Chat English</div>
            <div className="opt-sub">for Twitch · Twitch chat, translated into English as it happens</div>
          </div>
          <div className="flex items-center gap-2">
            <Chip tone={banner.tone === 'ok' ? 'ok' : 'warn'}>
              {banner.tone === 'ok' ? 'Engine ready' : 'Setup needed'}
            </Chip>
          </div>
        </header>

        <nav className="opt-nav" aria-label="Sections">
          <a href="#engines">Engines</a>
          <a href="#behavior">Behavior</a>
          <a href="#appearance">Appearance</a>
          <a href="#privacy">Privacy</a>
          <a href="#about">About</a>
        </nav>

        <div className="opt-banner" data-tone={banner.tone}>
          <span className="opt-banner-ico" data-tone={banner.tone}>
            {banner.tone === 'ok' ? <BoltIcon size={16} /> : <AlertIcon size={16} />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-semibold">{banner.title}</div>
            <p className="ui-hint mt-0.5">{banner.text}</p>
          </div>
          {banner.tone === 'warn' && (
            <a className="ui-btn ui-btn-primary ui-btn-sm" href="#engines">
              Set up engines
            </a>
          )}
        </div>

        <section id="engines" className="opt-section">
          <div className="opt-sec-head">
            <span className="opt-sec-num">01</span>
            <h2>Engines</h2>
            <p>On-device first · cloud fallback · AI when you want it</p>
          </div>

          <div className="opt-stack">
            <div className="ui-card opt-panel">
              <div className="opt-panel-head">
                <span className="opt-ico" data-tone={localSupported ? 'ok' : undefined}>
                  <BoltIcon size={17} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3>On-device translator</h3>
                    <Chip tone={localSupported ? 'ok' : 'warn'}>
                      {localSupported ? 'Ready' : 'Not ready'}
                    </Chip>
                    <Chip>Free · Private</Chip>
                  </div>
                  <p className="ui-hint">
                    Uses Opera’s built-in Web AI Translator. No key, no cost, nothing leaves your computer.
                  </p>
                </div>
                {!localSupported && (
                  <Button size="sm" variant="ghost" onClick={recheckOnDevice}>
                    Re-check
                  </Button>
                )}
              </div>

              {localSupported ? (
                <p className="ui-hint">
                  On-device translation is available in this browser session. The first message in a new
                  language downloads a small model pack — click the page once if the translator asks.
                </p>
              ) : (
                <>
                  <ol className="opt-steps">
                    <li>
                      Open Opera settings → Opera AI (<span className="opt-code">opera://settings/ai</span>).
                    </li>
                    <li>
                      Turn on <strong>Enable Web AI API</strong> and let the model finish downloading.
                    </li>
                    <li>Come back here and press Re-check. (Opera GX on Windows x64 or Apple silicon.)</li>
                  </ol>
                  <p className="ui-hint mt-2">
                    No Web AI? Add a cloud key or a Perfect English AI key below — chat translates either
                    way.
                  </p>
                </>
              )}
            </div>

            <div className="ui-card opt-panel">
              <div className="opt-panel-head">
                <span className="opt-ico" data-tone="cloud">
                  <CloudIcon size={17} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3>Cloud translation</h3>
                    <Chip tone="cloud">Fallback</Chip>
                    {hasCloud && <Chip tone="ok">Connected</Chip>}
                  </div>
                  <p className="ui-hint">
                    A neural translator (DeepL, Google Cloud or Azure) with your own key. Used when
                    on-device is unavailable.
                  </p>
                </div>
              </div>

              <div className="opt-form">
                <label className="opt-field">
                  <span className="ui-label">Provider</span>
                  <select
                    className="ui-input"
                    value={cloudProvider}
                    onChange={(event) => {
                      setCloudProvider(event.target.value as CloudProviderId | '');
                      setCloudKey('');
                      setCloudState(null);
                    }}
                  >
                    <option value="">Not configured</option>
                    {CLOUD_IDS.map((id) => (
                      <option key={id} value={id}>
                        {CLOUD_PROVIDERS[id].label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="opt-field">
                  <span className="ui-label">API key</span>
                  <input
                    className="ui-input"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={cloudProvider ? CLOUD_PROVIDERS[cloudProvider].keyHint : 'Choose a provider first'}
                    value={cloudKey}
                    disabled={!cloudProvider}
                    onChange={(event) => setCloudKey(event.target.value)}
                  />
                </label>
                {cloudProvider === 'azure' && (
                  <label className="opt-field">
                    <span className="ui-label">Region</span>
                    <input
                      className="ui-input"
                      placeholder="e.g. westeurope"
                      value={azureRegion}
                      onChange={(event) => setAzureRegion(event.target.value)}
                    />
                  </label>
                )}
                <div className="opt-actions span-2">
                  <Button variant="primary" onClick={() => void saveCloud()} disabled={busy !== null || !cloudProvider}>
                    {busy === 'cloud' ? 'Checking…' : 'Save & test'}
                  </Button>
                  <span className="opt-status" data-kind={cloudState?.kind}>
                    {cloudState?.text ?? ''}
                  </span>
                </div>
              </div>
            </div>

            <div className="ui-card opt-panel">
              <div className="opt-panel-head">
                <span className="opt-ico" data-tone="ai">
                  <SparkleIcon size={16} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3>Perfect English (AI)</h3>
                    <Chip tone="ai">✦ AI</Chip>
                    {hasLlm && <Chip tone="ok">Connected</Chip>}
                  </div>
                  <p className="ui-hint">
                    Natural, context-aware English. Click ✦ on any line, or switch on “Perfect English” in
                    the popup — messages are batched so fast chats stay cheap.
                  </p>
                </div>
              </div>

              <div className="opt-form">
                <label className="opt-field">
                  <span className="ui-label">Provider</span>
                  <select
                    className="ui-input"
                    value={llmProvider}
                    onChange={(event) => {
                      const next = event.target.value as LlmProviderId;
                      setLlmProvider(next);
                      setLlmModel(LLM_PROVIDERS[next].defaultModel);
                      setLlmKey('');
                      setLlmState(null);
                      setLlmNeedsPermission(false);
                    }}
                  >
                    {LLM_IDS.map((id) => (
                      <option key={id} value={id}>
                        {LLM_PROVIDERS[id].label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="opt-field">
                  <span className="ui-label">Model</span>
                  <input
                    className="ui-input"
                    spellCheck={false}
                    placeholder={llmMeta.defaultModel}
                    value={llmModel}
                    onChange={(event) => setLlmModel(event.target.value)}
                  />
                </label>
                {!llmMeta.keyless ? (
                  <label className="opt-field span-2">
                    <span className="ui-label">API key</span>
                    <input
                      className="ui-input"
                      type="password"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={llmMeta.keyHint}
                      value={llmKey}
                      onChange={(event) => setLlmKey(event.target.value)}
                    />
                  </label>
                ) : (
                  <p className="ui-hint span-2">
                    Ollama runs on your computer and needs no key. Keep{' '}
                    <span className="opt-code">ollama serve</span> running and pull the model first.
                  </p>
                )}
                <div className="opt-actions span-2">
                  <Button variant="primary" onClick={() => void saveLlm()} disabled={busy !== null}>
                    {busy === 'llm' ? 'Checking…' : 'Save & test'}
                  </Button>
                  <span className="opt-status" data-kind={llmState?.kind}>
                    {llmState?.text ?? ''}
                  </span>
                  {llmNeedsPermission && (
                    <Button size="sm" onClick={() => void grantLlmNetwork()} disabled={busy !== null}>
                      Allow network access
                    </Button>
                  )}
                </div>
              </div>

              <p className="ui-hint mt-3">
                Typical cost is a fraction of a cent per chat message with Flash-class models; your
                provider bills your key directly. Chat text goes only to the provider you pick here.
              </p>
            </div>
          </div>
        </section>

        <section id="behavior" className="opt-section">
          <div className="opt-sec-head">
            <span className="opt-sec-num">02</span>
            <h2>Behavior</h2>
            <p>How chat is translated and what is skipped</p>
          </div>

          <div className="ui-card opt-panel">
            <div className="opt-row">
              <div className="opt-row-main">
                <div className="opt-row-title">Default display</div>
                <p className="ui-hint">What every new translation looks like in chat.</p>
              </div>
              <div className="opt-row-control">
                <Segmented
                  ariaLabel="Default display"
                  value={settings.displayMode}
                  options={DISPLAY_OPTIONS}
                  onChange={(value) => void update({ displayMode: value })}
                />
              </div>
            </div>

            <div className="opt-row">
              <div className="opt-row-main">
                <div className="opt-row-title">Context for Perfect English</div>
                <p className="ui-hint">
                  Send the last few chat lines to the AI so wording fits the conversation. Turn off to
                  send only the message itself.
                </p>
              </div>
              <Toggle
                checked={settings.perfectContext}
                onChange={(value) => void update({ perfectContext: value })}
                label="Send recent chat context with Perfect English"
              />
            </div>

            <div className="opt-row">
              <div className="opt-row-main">
                <div className="opt-row-title">Skip commands</div>
                <p className="ui-hint">Leave messages like !commands to the bots.</p>
              </div>
              <Toggle
                checked={settings.skipCommands}
                onChange={(value) => void update({ skipCommands: value })}
                label="Skip chat commands"
              />
            </div>

            <div className="opt-row">
              <div className="opt-row-main">
                <div className="opt-row-title">Mention alerts</div>
                <p className="ui-hint">
                  Soft “ding-ding” and a notice when someone @mentions you in chat.
                </p>
              </div>
              <Toggle
                checked={settings.mentionAlerts}
                onChange={(value) => void update({ mentionAlerts: value })}
                label="Mention alerts"
              />
            </div>

            <div className="opt-row">
              <div className="opt-row-main">
                <div className="opt-row-title">Mention sound</div>
                <p className="ui-hint">Two quiet chime notes — no sound file, no network.</p>
              </div>
              <Toggle
                checked={settings.mentionSound}
                onChange={(value) => void update({ mentionSound: value })}
                label="Mention sound"
                disabled={!settings.mentionAlerts}
              />
            </div>

            <div className="opt-row">
              <div className="opt-row-main">
                <div className="opt-row-title">Visual mention notice</div>
                <p className="ui-hint">
                  Flashes the message, shows an on-page notice with a Show button, and puts a counter
                  in the tab title while the tab is in the background.
                </p>
              </div>
              <Toggle
                checked={settings.mentionVisual}
                onChange={(value) => void update({ mentionVisual: value })}
                label="Visual mention notice"
                disabled={!settings.mentionAlerts}
              />
            </div>

            <div className="opt-row">
              <div className="opt-row-main">
                <div className="opt-row-title">Your Twitch username</div>
                <p className="ui-hint">
                  Used to spot @mentions. It is detected automatically on Twitch when possible — type
                  it here if the field stays empty.
                </p>
                <input
                  className="ui-input mt-2"
                  value={loginText}
                  placeholder="e.g. ak666"
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(event) => setLoginText(event.target.value)}
                  onBlur={() => void saveLogin()}
                />
              </div>
            </div>

            <div className="opt-row">
              <div className="opt-row-main">
                <div className="opt-row-title">Muted words</div>
                <p className="ui-hint">Skip any message containing these words, separated by commas.</p>
                <input
                  className="ui-input mt-2"
                  value={mutedText}
                  placeholder="e.g. spoiler, giveaway"
                  onChange={(event) => setMutedText(event.target.value)}
                  onBlur={() => void saveMuted()}
                />
              </div>
            </div>

            <div className="opt-row">
              <div className="opt-row-main">
                <div className="opt-row-title">Only translate these languages</div>
                <p className="ui-hint">
                  Language codes separated by commas. Leave empty to translate every language.
                </p>
                <input
                  className="ui-input mt-2"
                  value={onlyText}
                  placeholder="e.g. es, fr, pt, ja"
                  onChange={(event) => setOnlyText(event.target.value)}
                  onBlur={() => void saveOnly()}
                />
              </div>
            </div>
          </div>
        </section>

        <section id="appearance" className="opt-section">
          <div className="opt-sec-head">
            <span className="opt-sec-num">03</span>
            <h2>Appearance</h2>
            <p>GX Neon, calmed down</p>
          </div>

          <div className="opt-two">
            <div className="ui-card opt-panel">
              <div className="flex items-center gap-2.5">
                <span className="opt-ico">
                  <EyeIcon size={17} />
                </span>
                <div>
                  <h3 className="opt-h3">Theme</h3>
                  <p className="ui-hint">Popup, options and the refine card.</p>
                </div>
              </div>
              <div className="opt-themes mt-4">
                {THEMES.map((theme) => (
                  <button
                    key={theme.value}
                    type="button"
                    className="opt-theme"
                    data-active={settings.theme === theme.value}
                    onClick={() => void update({ theme: theme.value })}
                  >
                    <span className="opt-swatch" data-theme={theme.value} />
                    {theme.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="ui-card opt-panel">
              <div className="flex items-center gap-2.5">
                <span className="opt-ico">
                  <KeyIcon size={17} />
                </span>
                <div>
                  <h3 className="opt-h3">Chat readability</h3>
                  <p className="ui-hint">Translation line size and motion.</p>
                </div>
              </div>
              <div className="mt-4">
                <div className="flex items-center justify-between">
                  <span className="ui-label">Translation size</span>
                  <span className="ui-mono text-[11px] text-[var(--text-2)]">{settings.textScale}%</span>
                </div>
                <input
                  className="opt-range mt-2"
                  type="range"
                  min={85}
                  max={125}
                  step={5}
                  value={settings.textScale}
                  aria-label="Translation size"
                  onChange={(event) => void update({ textScale: Number(event.target.value) })}
                />
              </div>
              <div className="mt-4 flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="opt-row-title">Reduce motion</div>
                  <p className="ui-hint">Calmer hover and press feedback in chat.</p>
                </div>
                <Toggle
                  checked={settings.reduceMotion}
                  onChange={(value) => void update({ reduceMotion: value })}
                  label="Reduce motion"
                />
              </div>
            </div>
          </div>
        </section>

        <section id="privacy" className="opt-section">
          <div className="opt-sec-head">
            <span className="opt-sec-num">04</span>
            <h2>Privacy &amp; data</h2>
            <p>Local by default, explicit when not</p>
          </div>

          <div className="ui-card opt-panel">
            <div className="opt-privacy">
              <p>
                <strong>On-device translation never leaves your computer.</strong> When you choose a
                cloud or AI engine, only the chat message being translated (plus a few recent lines as
                context, if you leave that on) is sent to the provider you picked. Usernames, badges,
                channel names and cookies are never sent.
              </p>
              <p className="mt-2">
                There are no accounts, no analytics and no servers of ours. API keys stay in this
                browser’s local extension storage. Chat text is never logged.
              </p>
            </div>

            <div className="opt-actions mt-4">
              <Button onClick={() => void copyDiagnostics()}>
                <CopyIcon size={14} /> Copy diagnostics
              </Button>
              <Button onClick={() => void clearCache()}>Clear translation cache</Button>
              <Button variant="danger" onClick={() => void resetEverything()}>
                Reset settings &amp; keys
              </Button>
            </div>
            {privacyNote && <p className="ui-hint mt-3">{privacyNote}</p>}
          </div>
        </section>

        <section id="about" className="opt-section">
          <div className="opt-sec-head">
            <span className="opt-sec-num">05</span>
            <h2>About</h2>
          </div>

          <div className="ui-card opt-panel">
            <div className="flex items-center gap-3">
              <img src="/icon/48.png" alt="" className="h-10 w-10 rounded-[12px]" />
              <div className="min-w-0 flex-1">
                <div className="opt-h3">Chat English for Twitch</div>
                <p className="ui-hint">Version {version} · Independent project — not affiliated with Twitch or Opera.</p>
              </div>
              <Chip>Made for Opera GX</Chip>
            </div>
          </div>
        </section>

        <footer className="opt-foot">
          <span>Chat English for Twitch · v{version}</span>
          <span>No accounts · No analytics · English only</span>
        </footer>
      </div>

      {flash && (
        <div className="ui-flash" data-kind={flash.kind} role="status">
          {flash.text}
        </div>
      )}
    </div>
  );
}
