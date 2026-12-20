import { describe, expect, it } from 'vitest';
import { cloudTranslate, llmComplete, type FetchLike } from '@/background/clients';
import { ProviderError } from '@/shared/providers';

function json(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  });
}

function fetchSpy(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { fetchImpl, calls };
}

function headerOf(init: RequestInit | undefined, name: string): string | undefined {
  const headers = (init?.headers ?? {}) as Record<string, string>;
  return headers[name];
}

describe('cloudTranslate', () => {
  it('calls DeepL with header auth, batching and detected languages', async () => {
    const { fetchImpl, calls } = fetchSpy(() =>
      json({
        translations: [
          { detected_source_language: 'ES', text: 'hello' },
          { detected_source_language: 'FR', text: 'friends' },
        ],
      }),
    );
    const out = await cloudTranslate({ provider: 'deepl', key: 'abc:fx', texts: ['hola', 'amis'], fetchImpl });

    expect(calls[0]!.url).toBe('https://api-free.deepl.com/v2/translate');
    expect(calls[0]!.init?.method).toBe('POST');
    expect(headerOf(calls[0]!.init, 'Authorization')).toBe('DeepL-Auth-Key abc:fx');
    const body = new URLSearchParams(String(calls[0]!.init?.body));
    expect(body.get('target_lang')).toBe('EN-US');
    expect(body.getAll('text')).toEqual(['hola', 'amis']);
    expect(out).toEqual([
      { text: 'hello', lang: 'es' },
      { text: 'friends', lang: 'fr' },
    ]);
  });

  it('uses the pro DeepL endpoint for non-free keys', async () => {
    const { fetchImpl, calls } = fetchSpy(() => json({ translations: [{ detected_source_language: 'DE', text: 'hi' }] }));
    await cloudTranslate({ provider: 'deepl', key: 'pro-key', texts: ['hallo'], fetchImpl });
    expect(calls[0]!.url).toBe('https://api.deepl.com/v2/translate');
  });

  it('calls Google Cloud v2 and decodes HTML entities', async () => {
    const { fetchImpl, calls } = fetchSpy(() =>
      json({ data: { translations: [{ translatedText: 'Hello &amp; welcome &#39;you&#39;', detectedSourceLanguage: 'es' }] } }),
    );
    const out = await cloudTranslate({ provider: 'google', key: 'gkey', texts: ['hola'], fetchImpl });

    expect(calls[0]!.url).toBe('https://translation.googleapis.com/language/translate/v2?key=gkey');
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ q: ['hola'], target: 'en', format: 'text' });
    expect(out).toEqual([{ text: "Hello & welcome 'you'", lang: 'es' }]);
  });

  it('calls Azure with region header and text objects', async () => {
    const { fetchImpl, calls } = fetchSpy(() =>
      json([{ translations: [{ text: 'hello' }], detectedLanguage: { language: 'es' } }]),
    );
    const out = await cloudTranslate({
      provider: 'azure',
      key: 'az',
      region: 'westeurope',
      texts: ['hola'],
      fetchImpl,
    });

    expect(calls[0]!.url).toBe('https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&to=en');
    expect(headerOf(calls[0]!.init, 'Ocp-Apim-Subscription-Key')).toBe('az');
    expect(headerOf(calls[0]!.init, 'Ocp-Apim-Subscription-Region')).toBe('westeurope');
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual([{ Text: 'hola' }]);
    expect(out).toEqual([{ text: 'hello', lang: 'es' }]);
  });

  it('rejects a missing key before calling fetch', async () => {
    let called = 0;
    const fetchImpl: FetchLike = async () => {
      called += 1;
      return json({});
    };
    await expect(cloudTranslate({ provider: 'deepl', key: '  ', texts: ['x'], fetchImpl })).rejects.toMatchObject({
      kind: 'config',
    });
    expect(called).toBe(0);
  });
});

describe('llmComplete', () => {
  const base = { system: 'sys prompt', user: 'usr prompt' };

  it('calls OpenAI-compatible chat completions with JSON mode', async () => {
    const { fetchImpl, calls } = fetchSpy(() => json({ choices: [{ message: { content: '{"items":[]}' } }] }));
    const text = await llmComplete({
      ...base,
      system: 'sys prompt — return JSON',
      provider: 'openai',
      key: 'sk',
      model: 'gpt-6-luna',
      fetchImpl,
    });

    expect(text).toBe('{"items":[]}');
    expect(calls[0]!.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(headerOf(calls[0]!.init, 'Authorization')).toBe('Bearer sk');
    const body = JSON.parse(String(calls[0]!.init?.body));
    expect(body).toMatchObject({
      model: 'gpt-6-luna',
      messages: [
        { role: 'system', content: 'sys prompt — return JSON' },
        { role: 'user', content: 'usr prompt' },
      ],
      temperature: 0.2,
      stream: false,
    });
    expect(body.response_format).toEqual({ type: 'json_object' });
  });

  it('calls DeepSeek and keyless Ollama', async () => {
    const deep = fetchSpy(() => json({ choices: [{ message: { content: '{}' } }] }));
    await llmComplete({ ...base, provider: 'deepseek', key: 'sk', model: 'deepseek-flash', fetchImpl: deep.fetchImpl });
    expect(deep.calls[0]!.url).toBe('https://api.deepseek.com/chat/completions');

    const ollama = fetchSpy(() => json({ choices: [{ message: { content: '{}' } }] }));
    await llmComplete({ ...base, provider: 'ollama', key: '', model: 'llama3.2', fetchImpl: ollama.fetchImpl });
    expect(ollama.calls[0]!.url).toBe('http://localhost:11434/v1/chat/completions');
    expect(headerOf(ollama.calls[0]!.init, 'Authorization')).toBeUndefined();
    expect(JSON.parse(String(ollama.calls[0]!.init?.body)).response_format).toBeUndefined();
  });

  it('calls Anthropic messages with browser access header', async () => {
    const { fetchImpl, calls } = fetchSpy(() =>
      json({ content: [{ type: 'text', text: '{"en":"hi"}' }] }),
    );
    const text = await llmComplete({ ...base, provider: 'anthropic', key: 'ak', model: 'claude-haiku-5-5', fetchImpl });

    expect(text).toBe('{"en":"hi"}');
    expect(calls[0]!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(headerOf(calls[0]!.init, 'x-api-key')).toBe('ak');
    expect(headerOf(calls[0]!.init, 'anthropic-version')).toBe('2023-06-01');
    expect(headerOf(calls[0]!.init, 'anthropic-dangerous-direct-browser-access')).toBe('true');
    const body = JSON.parse(String(calls[0]!.init?.body));
    expect(body).toMatchObject({
      model: 'claude-haiku-5-5',
      system: 'sys prompt',
      messages: [{ role: 'user', content: 'usr prompt' }],
    });
  });

  it('calls Gemini generateContent with system instruction and JSON mime', async () => {
    const { fetchImpl, calls } = fetchSpy(() =>
      json({ candidates: [{ content: { parts: [{ text: '{"en":"hi"}' }] } }] }),
    );
    const text = await llmComplete({
      ...base,
      provider: 'gemini',
      key: 'gk',
      model: 'gemini-3.5-flash-lite',
      fetchImpl,
    });

    expect(text).toBe('{"en":"hi"}');
    expect(calls[0]!.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=gk',
    );
    const body = JSON.parse(String(calls[0]!.init?.body));
    expect(body.system_instruction.parts[0].text).toBe('sys prompt');
    expect(body.contents[0].parts[0].text).toBe('usr prompt');
    expect(body.generationConfig.responseMimeType).toBe('application/json');
  });

  it('classifies auth, rate-limit, server and network errors', async () => {
    const auth = fetchSpy(() => json({ error: { message: 'Invalid API key' } }, { status: 401 }));
    const authError = await cloudTranslate({ provider: 'google', key: 'bad', texts: ['x'], fetchImpl: auth.fetchImpl }).catch(
      (error: unknown) => error,
    );
    expect(authError).toBeInstanceOf(ProviderError);
    expect(authError).toMatchObject({ kind: 'auth', status: 401, fatal: true, message: 'Invalid API key' });

    const rate = fetchSpy(() => json({ error: 'slow down' }, { status: 429, headers: { 'retry-after': '7' } }));
    await expect(
      cloudTranslate({ provider: 'google', key: 'k', texts: ['x'], fetchImpl: rate.fetchImpl }),
    ).rejects.toMatchObject({ kind: 'rate-limit', retryAfterMs: 7000, fatal: false });

    const server = fetchSpy(() => new Response('oops', { status: 503 }));
    await expect(
      llmComplete({ ...base, provider: 'openai', key: 'k', model: 'm', fetchImpl: server.fetchImpl }),
    ).rejects.toMatchObject({ kind: 'server', status: 503, fatal: false });

    const network = fetchSpy(() => {
      throw new TypeError('fetch failed');
    });
    await expect(
      llmComplete({ ...base, provider: 'openai', key: 'k', model: 'm', fetchImpl: network.fetchImpl }),
    ).rejects.toMatchObject({ kind: 'network' });
  });

  it('rejects missing keys and missing models, but allows keyless Ollama', async () => {
    await expect(llmComplete({ ...base, provider: 'openai', key: '', model: 'm' })).rejects.toMatchObject({
      kind: 'config',
    });
    await expect(llmComplete({ ...base, provider: 'openai', key: 'k', model: '  ' })).rejects.toMatchObject({
      kind: 'config',
    });
    const { fetchImpl } = fetchSpy(() => json({ choices: [{ message: { content: 'ok' } }] }));
    await expect(
      llmComplete({ ...base, provider: 'ollama', key: '', model: 'llama3.2', fetchImpl }),
    ).resolves.toBe('ok');
  });

  it('rejects empty model output', async () => {
    const { fetchImpl } = fetchSpy(() => json({ choices: [{ message: { content: '   ' } }] }));
    await expect(
      llmComplete({ ...base, provider: 'openai', key: 'k', model: 'm', fetchImpl }),
    ).rejects.toMatchObject({ kind: 'server' });
  });
});
