import { cloudTranslate, llmComplete, type FetchLike } from './clients';
import { LLM_PROVIDERS, ProviderError } from '@/shared/providers';
import {
  PromptParseError,
  buildBatchPrompt,
  buildRefinePrompt,
  parseBatchOutput,
  parseRefineOutput,
} from '@/shared/prompts';
import { getSecrets, getSettings, type Secrets, type Settings } from '@/shared/settings';

export interface TranslateItem {
  id: string;
  text: string;
}

export type RouterMessage =
  | { type: 'cxe:cloud.translate'; items: TranslateItem[] }
  | { type: 'cxe:llm.batch'; items: TranslateItem[]; context?: string[] }
  | { type: 'cxe:llm.refine'; text: string; context?: string[] }
  | { type: 'cxe:test'; target: 'cloud' | 'llm' };

export interface RouterError {
  code: string;
  message: string;
  fatal: boolean;
  retryAfterMs?: number;
}

export interface TranslateResultItem {
  id: string;
  ok: boolean;
  text?: string;
  lang?: string;
  note?: string;
  engine?: 'ondevice' | 'cloud' | 'perfect';
  error?: { code: string; message: string; fatal?: boolean; retryAfterMs?: number };
}

export interface RouterResponse {
  ok: boolean;
  results?: TranslateResultItem[];
  error?: RouterError;
  en?: string;
  lang?: string;
  note?: string;
  status?: number;
  detail?: string;
  latencyMs?: number;
  preview?: string;
  code?: string;
}

export interface RouterDeps {
  fetchImpl?: FetchLike;
  getSettings?: () => Promise<Settings>;
  getSecrets?: () => Promise<Secrets>;
}

function errorFromProvider(error: unknown): RouterError {
  if (error instanceof ProviderError) {
    return {
      code: error.kind,
      message: error.message,
      fatal: error.fatal,
      retryAfterMs: error.retryAfterMs,
    };
  }
  return { code: 'server', message: error instanceof Error ? error.message : String(error), fatal: false };
}

function llmConfig(settings: Settings, secrets: Secrets): { ok: true; model: string; key: string } | { ok: false; error: RouterError } {
  const meta = LLM_PROVIDERS[settings.llmProvider];
  if (!meta) return { ok: false, error: { code: 'config', message: 'Unknown AI provider', fatal: true } };
  const model = settings.llmModel.trim() || meta.defaultModel;
  const key = (secrets.llmKey ?? '').trim();
  if (!meta.keyless && !key) {
    return { ok: false, error: { code: 'config', message: 'Missing API key for Perfect English', fatal: true } };
  }
  return { ok: true, model, key };
}

export async function handleRouterMessage(
  message: RouterMessage,
  deps: RouterDeps = {},
): Promise<RouterResponse> {
  const readSettings = deps.getSettings ?? getSettings;
  const readSecrets = deps.getSecrets ?? getSecrets;
  const fetchImpl = deps.fetchImpl;

  if (!message || typeof message !== 'object') {
    return { ok: false, error: { code: 'bad-request', message: 'Unknown message', fatal: true } };
  }

  if (message.type === 'cxe:cloud.translate') {
    const [settings, secrets] = await Promise.all([readSettings(), readSecrets()]);
    const provider = settings.cloudProvider;
    if (!provider) {
      return { ok: false, error: { code: 'config', message: 'No cloud translation provider is configured', fatal: true } };
    }
    const key = (secrets.cloudKey ?? '').trim();
    if (!key) {
      return { ok: false, error: { code: 'config', message: 'Missing API key for the cloud provider', fatal: true } };
    }
    const items = Array.isArray(message.items) ? message.items : [];
    if (items.length === 0) return { ok: true, results: [] };

    try {
      const translations = await cloudTranslate({
        provider,
        key,
        region: settings.azureRegion,
        texts: items.map((item) => item.text),
        fetchImpl,
      });
      const results: TranslateResultItem[] = items.map((item, index) => {
        const translated = translations[index];
        const text = translated?.text ?? '';
        if (!text.trim()) {
          return {
            id: item.id,
            ok: false,
            error: { code: 'server', message: 'The provider returned an empty translation', fatal: false },
          };
        }
        return {
          id: item.id,
          ok: true,
          text,
          lang: translated?.lang || undefined,
          engine: 'cloud',
        };
      });
      return { ok: true, results };
    } catch (error) {
      return { ok: false, error: errorFromProvider(error) };
    }
  }

  if (message.type === 'cxe:llm.batch') {
    const [settings, secrets] = await Promise.all([readSettings(), readSecrets()]);
    const config = llmConfig(settings, secrets);
    if (!config.ok) return { ok: false, error: config.error };
    const items = Array.isArray(message.items) ? message.items : [];
    if (items.length === 0) return { ok: true, results: [] };

    const prompt = buildBatchPrompt(items, message.context ?? []);
    try {
      const raw = await llmComplete({
        provider: settings.llmProvider,
        key: config.key,
        model: config.model,
        system: prompt.system,
        user: prompt.user,
        fetchImpl,
      });
      const parsed = parseBatchOutput(raw, items);
      const results: TranslateResultItem[] = [];
      for (const item of parsed.ok) {
        const result: TranslateResultItem = {
          id: item.id,
          ok: true,
          text: item.en,
          engine: 'perfect',
        };
        if (item.lang) result.lang = item.lang;
        if (item.note) result.note = item.note;
        results.push(result);
      }
      for (const id of parsed.failedIds) {
        results.push({
          id,
          ok: false,
          error: { code: 'invalid-output', message: 'The AI response was missing this message', fatal: true },
        });
      }
      return { ok: true, results };
    } catch (error) {
      return { ok: false, error: errorFromProvider(error) };
    }
  }

  if (message.type === 'cxe:llm.refine') {
    const text = typeof message.text === 'string' ? message.text.trim() : '';
    if (!text) return { ok: false, error: { code: 'bad-request', message: 'Nothing to translate', fatal: true } };

    const [settings, secrets] = await Promise.all([readSettings(), readSecrets()]);
    const config = llmConfig(settings, secrets);
    if (!config.ok) return { ok: false, error: config.error };

    const prompt = buildRefinePrompt(text, message.context ?? []);
    try {
      const raw = await llmComplete({
        provider: settings.llmProvider,
        key: config.key,
        model: config.model,
        system: prompt.system,
        user: prompt.user,
        fetchImpl,
      });
      const parsed = parseRefineOutput(raw);
      const response: RouterResponse = { ok: true, en: parsed.en };
      if (parsed.lang) response.lang = parsed.lang;
      if (parsed.note) response.note = parsed.note;
      return response;
    } catch (error) {
      if (error instanceof PromptParseError) {
        return { ok: false, error: { code: 'invalid-output', message: error.message, fatal: true } };
      }
      return { ok: false, error: errorFromProvider(error) };
    }
  }

  if (message.type === 'cxe:test') {
    const started = Date.now();

    if (message.target === 'cloud') {
      const [settings, secrets] = await Promise.all([readSettings(), readSecrets()]);
      const provider = settings.cloudProvider;
      if (!provider) {
        return { ok: false, status: 0, detail: 'No cloud translation provider is selected', code: 'config' };
      }
      const key = (secrets.cloudKey ?? '').trim();
      if (!key) {
        return { ok: false, status: 0, detail: 'Missing API key for the cloud provider', code: 'config' };
      }
      try {
        const translations = await cloudTranslate({
          provider,
          key,
          region: settings.azureRegion,
          texts: ['Hello'],
          fetchImpl,
        });
        return {
          ok: true,
          status: 200,
          detail: 'Connected',
          latencyMs: Date.now() - started,
          preview: (translations[0]?.text ?? '').slice(0, 80),
        };
      } catch (error) {
        const info = errorFromProvider(error);
        return {
          ok: false,
          status: error instanceof ProviderError ? error.status ?? 0 : 0,
          detail: info.message,
          code: info.code,
        };
      }
    }

    if (message.target === 'llm') {
      const [settings, secrets] = await Promise.all([readSettings(), readSecrets()]);
      const config = llmConfig(settings, secrets);
      if (!config.ok) return { ok: false, status: 0, detail: config.error.message, code: config.error.code };
      try {
        const text = await llmComplete({
          provider: settings.llmProvider,
          key: config.key,
          model: config.model,
          system: 'You are a connection test. Reply with the single word: ok.',
          user: 'ping',
          fetchImpl,
          maxTokens: 512,
        });
        return {
          ok: true,
          status: 200,
          detail: 'Connected',
          latencyMs: Date.now() - started,
          preview: text.slice(0, 80),
        };
      } catch (error) {
        const info = errorFromProvider(error);
        return {
          ok: false,
          status: error instanceof ProviderError ? error.status ?? 0 : 0,
          detail: info.message,
          code: info.code,
        };
      }
    }
  }

  return { ok: false, error: { code: 'bad-request', message: 'Unknown message type', fatal: true } };
}
