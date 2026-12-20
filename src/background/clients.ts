import { CLOUD_PROVIDERS, LLM_PROVIDERS, ProviderError, type ProviderErrorKind } from '@/shared/providers';
import type { CloudProviderId, LlmProviderId } from '@/shared/settings';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface CloudTranslateRequest {
  provider: CloudProviderId;
  key: string;
  region?: string;
  texts: string[];
  fetchImpl?: FetchLike;
}

export interface CloudTranslation {
  text: string;
  lang?: string;
}

export interface LlmRequest {
  provider: LlmProviderId;
  key: string;
  model: string;
  system: string;
  user: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  maxTokens?: number;
  temperature?: number;
}

const DEFAULT_TIMEOUT_MS = 20_000;

function defaultFetch(): FetchLike {
  const fn = (globalThis as { fetch?: FetchLike }).fetch;
  if (!fn) throw new ProviderError('fetch is unavailable', 'config');
  return fn.bind(globalThis);
}

function classifyStatus(status: number): ProviderErrorKind {
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate-limit';
  if (status >= 500) return 'server';
  return 'bad-request';
}

function parseRetryAfter(response: Response): number | undefined {
  const header = response.headers.get('retry-after');
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const when = Date.parse(header);
  if (!Number.isNaN(when)) return Math.max(0, when - Date.now());
  return undefined;
}

async function errorMessage(response: Response): Promise<string> {
  try {
    const text = await response.text();
    try {
      const body = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
      const nested = typeof body.error === 'object' ? body.error?.message : body.error;
      return String(nested || body.message || text).slice(0, 240);
    } catch {
      return text.slice(0, 240) || response.statusText || `HTTP ${response.status}`;
    }
  } catch {
    return response.statusText || `HTTP ${response.status}`;
  }
}

async function request(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetchImpl(url, { ...init, signal: controller.signal });
  } catch (error) {
    if ((error as { name?: string } | undefined)?.name === 'AbortError') {
      throw new ProviderError('The provider took too long to respond', 'timeout');
    }
    throw new ProviderError('Network error reaching the provider', 'network');
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const message = await errorMessage(response);
    throw new ProviderError(message || `HTTP ${response.status}`, classifyStatus(response.status), {
      status: response.status,
      retryAfterMs: parseRetryAfter(response),
    });
  }
  return response;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

async function translateDeepL(
  req: CloudTranslateRequest,
  fetchImpl: FetchLike,
): Promise<CloudTranslation[]> {
  const url = req.key.trim().endsWith(':fx')
    ? 'https://api-free.deepl.com/v2/translate'
    : 'https://api.deepl.com/v2/translate';
  const body = new URLSearchParams();
  body.set('target_lang', 'EN-US');
  for (const text of req.texts) body.append('text', text);

  const response = await request(fetchImpl, url, {
    method: 'POST',
    headers: {
      Authorization: `DeepL-Auth-Key ${req.key.trim()}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });
  const data = (await response.json()) as {
    translations?: Array<{ detected_source_language?: string; text?: string }>;
  };
  const translations = data.translations ?? [];
  return req.texts.map((_, index) => ({
    text: translations[index]?.text ?? '',
    lang: translations[index]?.detected_source_language?.toLowerCase(),
  }));
}

async function translateGoogle(
  req: CloudTranslateRequest,
  fetchImpl: FetchLike,
): Promise<CloudTranslation[]> {
  const url = `https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(req.key.trim())}`;
  const response = await request(fetchImpl, url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ q: req.texts, target: 'en', format: 'text' }),
  });
  const data = (await response.json()) as {
    data?: {
      translations?: Array<{ translatedText?: string; detectedSourceLanguage?: string }>;
    };
  };
  const translations = data.data?.translations ?? [];
  return req.texts.map((_, index) => ({
    text: decodeHtmlEntities(translations[index]?.translatedText ?? ''),
    lang: translations[index]?.detectedSourceLanguage?.toLowerCase(),
  }));
}

async function translateAzure(
  req: CloudTranslateRequest,
  fetchImpl: FetchLike,
): Promise<CloudTranslation[]> {
  const url = 'https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&to=en';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Ocp-Apim-Subscription-Key': req.key.trim(),
  };
  if (req.region?.trim()) headers['Ocp-Apim-Subscription-Region'] = req.region.trim();

  const response = await request(fetchImpl, url, {
    method: 'POST',
    headers,
    body: JSON.stringify(req.texts.map((text) => ({ Text: text }))),
  });
  const data = (await response.json()) as Array<{
    translations?: Array<{ text?: string }>;
    detectedLanguage?: { language?: string };
  }>;
  return req.texts.map((_, index) => ({
    text: data[index]?.translations?.[0]?.text ?? '',
    lang: data[index]?.detectedLanguage?.language?.toLowerCase(),
  }));
}

/** Translate a batch of plain-text segments into English through the chosen NMT provider. */
export async function cloudTranslate(req: CloudTranslateRequest): Promise<CloudTranslation[]> {
  const fetchImpl = req.fetchImpl ?? defaultFetch();
  if (!req.key.trim()) throw new ProviderError('Missing API key', 'config');
  if (!CLOUD_PROVIDERS[req.provider]) throw new ProviderError('Unknown cloud provider', 'config');

  if (req.provider === 'deepl') return translateDeepL(req, fetchImpl);
  if (req.provider === 'google') return translateGoogle(req, fetchImpl);
  return translateAzure(req, fetchImpl);
}

async function completeOpenAiCompatible(req: LlmRequest, fetchImpl: FetchLike, baseUrl: string) {
  const meta = LLM_PROVIDERS[req.provider];
  if (!meta.keyless && !req.key.trim()) throw new ProviderError('Missing API key', 'config');
  const url = `${baseUrl.replace(/\/$/, '')}/chat/completions`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (req.key.trim()) headers.Authorization = `Bearer ${req.key.trim()}`;
  const body: Record<string, unknown> = {
    model: req.model,
    messages: [
      { role: 'system', content: req.system },
      { role: 'user', content: req.user },
    ],
    temperature: req.temperature ?? 0.2,
    max_tokens: req.maxTokens ?? 4000,
    stream: false,
  };
  if (req.provider === 'openai' || req.provider === 'deepseek') {
    // OpenAI-compatible APIs reject response_format json_object unless the prompt mentions JSON
    // (the connection test is plain text); only request it when the prompt actually asks for JSON.
    if (/json/i.test(`${req.system}\n${req.user}`)) {
      body.response_format = { type: 'json_object' };
    }
  }

  const response = await request(fetchImpl, url, { method: 'POST', headers, body: JSON.stringify(body) });
  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new ProviderError('The model returned an empty response', 'server');
  }
  return content;
}

async function completeAnthropic(req: LlmRequest, fetchImpl: FetchLike): Promise<string> {
  if (!req.key.trim()) throw new ProviderError('Missing API key', 'config');
  const response = await request(fetchImpl, 'https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': req.key.trim(),
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: req.model,
      max_tokens: req.maxTokens ?? 4000,
      temperature: req.temperature ?? 0.2,
      system: req.system,
      messages: [{ role: 'user', content: req.user }],
    }),
  });
  const data = (await response.json()) as { content?: Array<{ type?: string; text?: string }> };
  const text = (data.content ?? [])
    .filter((part) => part.type === 'text')
    .map((part) => part.text ?? '')
    .join('');
  if (!text.trim()) throw new ProviderError('The model returned an empty response', 'server');
  return text;
}

async function completeGemini(req: LlmRequest, fetchImpl: FetchLike): Promise<string> {
  if (!req.key.trim()) throw new ProviderError('Missing API key', 'config');
  const model = encodeURIComponent(req.model);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
    req.key.trim(),
  )}`;
  const response = await request(fetchImpl, url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: req.system }] },
      contents: [{ role: 'user', parts: [{ text: req.user }] }],
      generationConfig: {
        temperature: req.temperature ?? 0.2,
        maxOutputTokens: req.maxTokens ?? 4000,
        responseMimeType: 'application/json',
      },
    }),
  });
  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = (data.candidates?.[0]?.content?.parts ?? [])
    .map((part) => part.text ?? '')
    .join('');
  if (!text.trim()) throw new ProviderError('The model returned an empty response', 'server');
  return text;
}

/** One chat-completions call returning the raw text content. */
export async function llmComplete(req: LlmRequest): Promise<string> {
  const fetchImpl = req.fetchImpl ?? defaultFetch();
  if (!req.model.trim()) throw new ProviderError('Missing model name', 'config');

  switch (req.provider) {
    case 'openai':
    case 'deepseek':
    case 'ollama':
      return completeOpenAiCompatible(req, fetchImpl, LLM_PROVIDERS[req.provider].baseUrl);
    case 'anthropic':
      return completeAnthropic(req, fetchImpl);
    case 'gemini':
      return completeGemini(req, fetchImpl);
    default:
      throw new ProviderError('Unknown AI provider', 'config');
  }
}
