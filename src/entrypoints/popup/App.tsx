import { useCallback, useEffect, useMemo, useState } from 'react';
import { browser } from 'wxt/browser';
import { Button, Segmented, Toggle } from '@/shared/components';
import { ArrowRightIcon, BellIcon, GearIcon, RefreshIcon, SparkleIcon } from '@/shared/icons';
import { langLabel } from '@/shared/languages';
import { resolvePlan } from '@/shared/plan';
import { LLM_PROVIDERS } from '@/shared/providers';
import {
  getSecrets,
  getSettings,
  onSettingsChanged,
  saveSettings,
  type DisplayMode,
  type EngineChoice,
  type Secrets,
  type Settings,
} from '@/shared/settings';

interface TabStatus {
  foundChat: boolean;
  enabled: boolean;
  stats: { translated: number; skipped: number; errors: number };
  pending: number;
  sourceLang: string | null;
  engineLabel: string;
  local: { supported: boolean };
  hasCloudKey: boolean;
  hasLlmKey: boolean;
  selfLogin?: string | null;
}

type TabState = 'loading' | 'not-twitch' | 'connected' | 'disconnected';

const DISPLAY_OPTIONS: Array<{ value: DisplayMode; label: string }> = [
  { value: 'under', label: 'Under' },
  { value: 'replace', label: 'Replace' },
  { value: 'hover', label: 'Hover' },
];

const DISPLAY_HINT: Record<DisplayMode, string> = {
  under: 'English sits under every message — the original stays.',
  replace: 'English takes the message’s place; hover to see the original.',
  hover: 'Translate a message only when you hover it.',
};

const ENGINE_OPTIONS: Array<{ value: EngineChoice; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'ondevice', label: 'On-device' },
  { value: 'cloud', label: 'Cloud' },
  { value: 'perfect', label: '✦ AI' },
];

const ENGINE_HINT: Record<EngineChoice, string> = {
  auto: 'On-device first, then your cloud or AI key.',
  ondevice: 'Free and private — needs Opera Web AI enabled.',
  cloud: 'Translate with your cloud key (DeepL, Google or Azure).',
  perfect: 'AI for every message, batched to stay quick.',
};

export default function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [secrets, setSecrets] = useState<Secrets>({});
  const [status, setStatus] = useState<TabStatus | null>(null);
  const [tabState, setTabState] = useState<TabState>('loading');
  const [tabId, setTabId] = useState<number | null>(null);

  const refreshStatus = useCallback(async () => {
    try {
      const tabs = await browser.tabs.query({ active: true, currentWindow: true });
      const active = tabs[0];
      if (!active?.id) {
        setTabState('not-twitch');
        setStatus(null);
        return;
      }
      setTabId(active.id);
      if (!active.url || !active.url.startsWith('https://www.twitch.tv/')) {
        setTabState('not-twitch');
        setStatus(null);
        return;
      }
      try {
        const result = (await browser.tabs.sendMessage(active.id, { type: 'cxe:status' })) as
          | TabStatus
          | undefined;
        if (result && typeof result === 'object') {
          setStatus(result);
          setTabState('connected');
        } else {
          setStatus(null);
          setTabState('disconnected');
        }
      } catch {
        setStatus(null);
        setTabState('disconnected');
      }
    } catch {
      setTabState('not-twitch');
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [loadedSettings, loadedSecrets] = await Promise.all([getSettings(), getSecrets()]);
      if (cancelled) return;
      setSettings(loadedSettings);
      setSecrets(loadedSecrets);
    })();

    const off = onSettingsChanged((next) => setSettings(next));
    const onStorage = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && 'secrets' in changes) void getSecrets().then(setSecrets);
    };
    browser.storage.onChanged.addListener(onStorage);
    return () => {
      cancelled = true;
      off();
      browser.storage.onChanged.removeListener(onStorage);
    };
  }, []);

  useEffect(() => {
    if (settings) document.documentElement.dataset.theme = settings.theme;
  }, [settings?.theme]);

  useEffect(() => {
    if (!settings) return;
    void refreshStatus();
    const timer = setInterval(() => void refreshStatus(), 1000);
    return () => clearInterval(timer);
  }, [settings, refreshStatus]);

  const hasLlm = useMemo(
    () =>
      !!settings &&
      (!!secrets.llmKey || LLM_PROVIDERS[settings.llmProvider]?.keyless === true),
    [settings, secrets],
  );

  if (!settings) return <main className="popup" />;

  const hasCloud = !!secrets.cloudKey && !!settings.cloudProvider;
  const plan = resolvePlan({
    engine: settings.engine,
    perfectAuto: settings.perfectAuto,
    hasCloud,
    hasLlm,
    localSupported: status?.local.supported ?? false,
  });

  let dot: 'muted' | 'ok' | 'warn' | 'err' = 'muted';
  let headline = 'Checking…';
  let detail = '';

  if (!settings.enabled) {
    headline = 'Paused';
    detail = 'Turn on to translate chat';
  } else if (tabState === 'not-twitch') {
    headline = 'Open twitch.tv';
    detail = 'Chat translates automatically as you watch';
  } else if (tabState === 'disconnected') {
    headline = 'Reload the Twitch tab';
    detail = 'The translator is not connected on this page yet';
    dot = 'warn';
  } else if (tabState === 'connected' && status) {
    if (plan.none) {
      headline = 'No engine ready';
      detail = 'Open options to connect an engine';
      dot = 'warn';
    } else if (status.sourceLang) {
      headline = `${langLabel(status.sourceLang)} → English`;
      detail = `${status.engineLabel}${status.pending > 0 ? ` · ${status.pending} in line` : ''}`;
      dot = 'ok';
    } else {
      headline = 'Watching chat';
      detail = status.engineLabel;
      dot = 'ok';
    }
  }

  async function update(patch: Partial<Settings>): Promise<void> {
    const next = await saveSettings(patch);
    setSettings(next);
  }

  const openOptions = () => void browser.runtime.openOptionsPage();

  return (
    <main className="popup">
      <header className="flex items-center gap-2.5 px-0.5">
        <img src="/icon/32.png" alt="" className="h-8 w-8 rounded-[9px] shadow-lg" />
        <div className="min-w-0 flex-1">
          <div className="ui-title text-[15px] leading-none">Chat English</div>
          <div className="mt-1 text-[11px] text-[var(--text-3)]">for Twitch</div>
        </div>
        <button
          type="button"
          className="ui-btn ui-btn-ghost pop-icon-btn"
          aria-label="Open options"
          onClick={openOptions}
        >
          <GearIcon size={17} />
        </button>
      </header>

      <section className="ui-card p-3.5">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="ui-label">Translate chat</div>
            <div className="mt-1.5 flex items-center gap-2">
              <span className="ui-dot" data-tone={dot} />
              <span className="text-[14px] font-semibold leading-tight tracking-[-0.01em]">
                {headline}
              </span>
            </div>
            <div className="ui-hint mt-1">{detail}</div>
          </div>
          <Toggle
            checked={settings.enabled}
            onChange={(value) => void update({ enabled: value })}
            label="Translate chat"
          />
        </div>

        {tabState === 'disconnected' && tabId !== null && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg-0)] py-1.5 pl-3 pr-1.5">
            <span className="ui-hint">Twitch tab opened before the extension loaded?</span>
            <Button size="sm" variant="ghost" onClick={() => void browser.tabs.reload(tabId)}>
              <RefreshIcon size={13} /> Reload
            </Button>
          </div>
        )}
      </section>

      <section className="ui-card p-3.5">
        <div className="ui-label mb-2">Display</div>
        <Segmented
          ariaLabel="Display mode"
          value={settings.displayMode}
          options={DISPLAY_OPTIONS}
          onChange={(value) => void update({ displayMode: value })}
        />
        <p className="ui-hint mt-2">{DISPLAY_HINT[settings.displayMode]}</p>
      </section>

      <section className="ui-card p-3.5">
        <div className="ui-label mb-2">Engine</div>
        <Segmented
          ariaLabel="Engine"
          value={settings.engine}
          options={ENGINE_OPTIONS}
          onChange={(value) => void update({ engine: value })}
        />
        <p className="ui-hint mt-2">{ENGINE_HINT[settings.engine]}</p>
      </section>

      <section className="ui-card p-3.5">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <SparkleIcon size={14} className="text-[var(--gx-2)]" />
              <span className="ui-title text-[13px]">Perfect English</span>
            </div>
            <p className="ui-hint mt-1">
              {hasLlm
                ? settings.perfectAuto
                  ? 'AI writes every line — natural and contextual.'
                  : 'Click ✦ on any line to perfect it.'
                : 'Add an AI key to unlock natural AI translation.'}
            </p>
          </div>
          <Toggle
            checked={settings.perfectAuto}
            onChange={(value) => void update({ perfectAuto: value })}
            label="Perfect English for every message"
            disabled={!hasLlm && !settings.perfectAuto}
          />
        </div>
        {!hasLlm && (
          <button
            type="button"
            className="mt-2 inline-flex items-center gap-1 text-[11.5px] font-semibold text-[var(--gx-2)] hover:text-[var(--text)]"
            onClick={openOptions}
          >
            Add your key in options <ArrowRightIcon size={12} />
          </button>
        )}
      </section>

      <section className="ui-card p-3.5">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <BellIcon size={14} className="text-[var(--gx-2)]" />
              <span className="ui-title text-[13px]">Mention alerts</span>
            </div>
            <p className="ui-hint mt-1">
              {!settings.mentionAlerts
                ? 'Muted — no sound or notice for mentions.'
                : status?.selfLogin
                  ? `Ding-ding and a notice when someone @mentions @${status.selfLogin}.`
                  : 'Ding-ding and a notice when someone @mentions you. Set your username in options if it stays quiet.'}
            </p>
          </div>
          <Toggle
            checked={settings.mentionAlerts}
            onChange={(value) => void update({ mentionAlerts: value })}
            label="Mention alerts"
          />
        </div>
      </section>

      <footer className="flex items-center justify-between gap-2 px-1 pt-0.5">
        <div className="ui-mono text-[10px] text-[var(--text-3)]">
          {status
            ? `${status.stats.translated} translated · ${status.stats.skipped} skipped · ${status.stats.errors} errors`
            : 'No chat connected'}
        </div>
        <Button size="sm" variant="ghost" onClick={openOptions}>
          Options <ArrowRightIcon size={12} />
        </Button>
      </footer>
    </main>
  );
}
