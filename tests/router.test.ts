import { describe, expect, it } from 'vitest';
import { handleRouterMessage, type RouterDeps, type RouterMessage } from '@/background/router';
import type { FetchLike } from '@/background/clients';
import { DEFAULT_SETTINGS, type Settings } from '@/shared/settings';

function settings(patch: Partial<Settings> = {}): Settings {
  return { ...DEFAULT_SETTINGS, ...patch };
}

function json(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  });
}

function deps(options: {
  fetchImpl: FetchLike;
  settings?: Partial<Settings>;
  secrets?: { cloudKey?: string; llmKey?: string };
}): RouterDeps {
  return {
    fetchImpl: options.fetchImpl,
    getSettings: async () => settings(options.settings),
    getSecrets: async () => options.secrets ?? {},
  };
}

describe('router', () => {
  it('translates a cloud batch through the configured provider', async () => {
    let seenBody = '';
    const res = await handleRouterMessage(
      { type: 'cxe:cloud.translate', items: [{ id: 'a', text: 'hola' }] } satisfies RouterMessage,
      deps({
        fetchImpl: async (_url, init) => {
          seenBody = String(init?.body);
          return json({ translations: [{ detected_source_language: 'ES', text: 'hello' }] });
        },
        settings: { cloudProvider: 'deepl' },
        secrets: { cloudKey: 'key:fx' },
      }),
    );

    expect(res.ok).toBe(true);
    expect(res.results).toEqual([{ id: 'a', ok: true, text: 'hello', lang: 'es', engine: 'cloud' }]);
    expect(seenBody).toContain('text=hola');
  });

  it('returns a config error for a cloud call with no provider or key', async () => {
    const noProvider = await handleRouterMessage(
      { type: 'cxe:cloud.translate', items: [{ id: 'a', text: 'hola' }] },
      deps({ fetchImpl: async () => json({}), settings: { cloudProvider: null }, secrets: { cloudKey: 'k' } }),
    );
    expect(noProvider.ok).toBe(false);
    expect(noProvider.error).toMatchObject({ code: 'config', fatal: true });

    const noKey = await handleRouterMessage(
      { type: 'cxe:cloud.translate', items: [{ id: 'a', text: 'hola' }] },
      deps({ fetchImpl: async () => json({}), settings: { cloudProvider: 'deepl' }, secrets: {} }),
    );
    expect(noKey.ok).toBe(false);
    expect(noKey.error).toMatchObject({ code: 'config', fatal: true });
  });

  it('translates an AI batch and reports per-item results', async () => {
    let seenUrl = '';
    const res = await handleRouterMessage(
      {
        type: 'cxe:llm.batch',
        items: [
          { id: 'a', text: 'hola' },
          { id: 'b', text: 'adios' },
        ],
        context: ['previous line'],
      },
      deps({
        fetchImpl: async (url) => {
          seenUrl = url;
          return json({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    items: [
                      { id: 'a', en: 'hello', lang: 'es', note: 'casual' },
                      { id: 'b', en: '' },
                    ],
                  }),
                },
              },
            ],
          });
        },
        settings: { llmProvider: 'deepseek', llmModel: 'deepseek-flash' },
        secrets: { llmKey: 'sk-test' },
      }),
    );

    expect(seenUrl).toBe('https://api.deepseek.com/chat/completions');
    expect(res.ok).toBe(true);
    expect(res.results).toEqual([
      { id: 'a', ok: true, text: 'hello', lang: 'es', note: 'casual', engine: 'perfect' },
      {
        id: 'b',
        ok: false,
        error: { code: 'invalid-output', message: 'The AI response was missing this message', fatal: true },
      },
    ]);
  });

  it('turns malformed AI output into per-item invalid-output results', async () => {
    const res = await handleRouterMessage(
      {
        type: 'cxe:llm.batch',
        items: [
          { id: 'a', text: 'hola' },
          { id: 'b', text: 'adios' },
        ],
      },
      deps({
        fetchImpl: async () => json({ choices: [{ message: { content: 'sorry, I cannot do that' } }] }),
        settings: { llmProvider: 'deepseek' },
        secrets: { llmKey: 'sk-test' },
      }),
    );
    expect(res.ok).toBe(true);
    expect(res.results).toHaveLength(2);
    expect(res.results!.every((item) => !item.ok && item.error?.code === 'invalid-output')).toBe(true);
  });

  it('requires an AI key (except for Ollama)', async () => {
    const noKey = await handleRouterMessage(
      { type: 'cxe:llm.batch', items: [{ id: 'a', text: 'hola' }] },
      deps({
        fetchImpl: async () => json({}),
        settings: { llmProvider: 'deepseek' },
        secrets: {},
      }),
    );
    expect(noKey.ok).toBe(false);
    expect(noKey.error).toMatchObject({ code: 'config', fatal: true });

    const ollama = await handleRouterMessage(
      { type: 'cxe:llm.batch', items: [{ id: 'a', text: 'hola' }] },
      deps({
        fetchImpl: async () =>
          json({ choices: [{ message: { content: '{"items":[{"id":"a","en":"hello"}]}' } }] }),
        settings: { llmProvider: 'ollama', llmModel: 'llama3.2' },
        secrets: {},
      }),
    );
    expect(ollama.ok).toBe(true);
    expect(ollama.results).toEqual([{ id: 'a', ok: true, text: 'hello', engine: 'perfect' }]);
  });

  it('maps provider failures to a router error', async () => {
    const res = await handleRouterMessage(
      { type: 'cxe:cloud.translate', items: [{ id: 'a', text: 'hola' }] },
      deps({
        fetchImpl: async () => json({ error: { message: 'bad key' } }, { status: 401 }),
        settings: { cloudProvider: 'deepl' },
        secrets: { cloudKey: 'bad' },
      }),
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatchObject({ code: 'auth', message: 'bad key', fatal: true });
  });

  it('refines a single message and validates the JSON', async () => {
    const ok = await handleRouterMessage(
      { type: 'cxe:llm.refine', text: 'no manches', context: ['context'] },
      deps({
        fetchImpl: async () =>
          json({ choices: [{ message: { content: '{"en":"no way","lang":"es","note":"slang"}' } }] }),
        settings: { llmProvider: 'deepseek' },
        secrets: { llmKey: 'sk-test' },
      }),
    );
    expect(ok).toMatchObject({ ok: true, en: 'no way', lang: 'es', note: 'slang' });

    const bad = await handleRouterMessage(
      { type: 'cxe:llm.refine', text: 'no manches' },
      deps({
        fetchImpl: async () => json({ choices: [{ message: { content: 'nope' } }] }),
        settings: { llmProvider: 'deepseek' },
        secrets: { llmKey: 'sk-test' },
      }),
    );
    expect(bad.ok).toBe(false);
    expect(bad.error).toMatchObject({ code: 'invalid-output', fatal: true });

    const empty = await handleRouterMessage(
      { type: 'cxe:llm.refine', text: '   ' },
      deps({ fetchImpl: async () => json({}) }),
    );
    expect(empty.ok).toBe(false);
    expect(empty.error).toMatchObject({ code: 'bad-request', fatal: true });
  });

  it('tests connections with fixed text that never contains chat content', async () => {
    const cloudBodies: string[] = [];
    const cloud = await handleRouterMessage(
      { type: 'cxe:test', target: 'cloud' },
      deps({
        fetchImpl: async (_url, init) => {
          cloudBodies.push(String(init?.body));
          return json({ data: { translations: [{ translatedText: 'Hello', detectedSourceLanguage: 'en' }] } });
        },
        settings: { cloudProvider: 'google' },
        secrets: { cloudKey: 'gkey' },
      }),
    );
    expect(cloud).toMatchObject({ ok: true, status: 200, detail: 'Connected', preview: 'Hello' });
    expect(JSON.parse(cloudBodies[0]!)).toEqual({ q: ['Hello'], target: 'en', format: 'text' });

    const llmBodies: string[] = [];
    const llm = await handleRouterMessage(
      { type: 'cxe:test', target: 'llm' },
      deps({
        fetchImpl: async (_url, init) => {
          llmBodies.push(String(init?.body));
          return json({ choices: [{ message: { content: 'ok' } }] });
        },
        settings: { llmProvider: 'deepseek', llmModel: 'deepseek-flash' },
        secrets: { llmKey: 'sk-test' },
      }),
    );
    expect(llm).toMatchObject({ ok: true, status: 200, detail: 'Connected', preview: 'ok' });
    const llmBody = JSON.parse(llmBodies[0]!) as { messages: Array<{ role: string; content: string }> };
    expect(llmBody.messages[1]).toEqual({ role: 'user', content: 'ping' });

    const missing = await handleRouterMessage(
      { type: 'cxe:test', target: 'cloud' },
      deps({ fetchImpl: async () => json({}), settings: { cloudProvider: null }, secrets: {} }),
    );
    expect(missing).toMatchObject({ ok: false, status: 0, code: 'config' });
  });

  it('surfaces provider status and detail on a failed connection test', async () => {
    const res = await handleRouterMessage(
      { type: 'cxe:test', target: 'llm' },
      deps({
        fetchImpl: async () => json({ error: { message: 'Invalid API key' } }, { status: 401 }),
        settings: { llmProvider: 'deepseek' },
        secrets: { llmKey: 'bad' },
      }),
    );
    expect(res).toMatchObject({ ok: false, status: 401, detail: 'Invalid API key', code: 'auth' });
  });

  it('rejects unknown messages', async () => {
    const res = await handleRouterMessage({ type: 'nope' } as unknown as RouterMessage);
    expect(res.ok).toBe(false);
    expect(res.error).toMatchObject({ code: 'bad-request', fatal: true });
  });
});
