import { describe, expect, it, vi } from 'vitest';
import { llmComplete } from '@/background/clients';

function okResponse(content: string): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('llmComplete request shaping', () => {
  it('asks DeepSeek for a JSON object when the prompt mentions JSON', async () => {
    const fetchImpl = vi.fn(async (_input: string, _init?: RequestInit) => okResponse('{"items":[]}'));
    await llmComplete({
      provider: 'deepseek',
      key: 'k',
      model: 'deepseek-flash',
      system: 'Return JSON please',
      user: 'hi',
      fetchImpl,
    });
    const body = JSON.parse(String(fetchImpl.mock.calls[0]![1]!.body));
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(fetchImpl.mock.calls[0]![0]).toBe('https://api.deepseek.com/chat/completions');
  });

  it('omits response_format for plain-text prompts such as the connection test', async () => {
    const fetchImpl = vi.fn(async (_input: string, _init?: RequestInit) => okResponse('ok'));
    const out = await llmComplete({
      provider: 'deepseek',
      key: 'k',
      model: 'deepseek-flash',
      system: 'You are a connection test. Reply with the single word: ok.',
      user: 'ping',
      fetchImpl,
    });
    expect(out).toBe('ok');
    const body = JSON.parse(String(fetchImpl.mock.calls[0]![1]!.body));
    expect(body.response_format).toBeUndefined();
  });

  it('uses the OpenAI-compatible URL for Ollama without an Authorization header', async () => {
    const fetchImpl = vi.fn(async (_input: string, _init?: RequestInit) => okResponse('{"items":[]}'));
    await llmComplete({
      provider: 'ollama',
      key: '',
      model: 'llama3.2',
      system: 'Return JSON',
      user: 'hi',
      fetchImpl,
    });
    expect(fetchImpl.mock.calls[0]![0]).toBe('http://localhost:11434/v1/chat/completions');
    const headers = fetchImpl.mock.calls[0]![1]!.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
  });

  it('classifies an auth failure with the provider message', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), { status: 401 }),
    );
    await expect(
      llmComplete({
        provider: 'openai',
        key: 'bad',
        model: 'gpt-6-luna',
        system: 'Return JSON',
        user: 'hi',
        fetchImpl,
      }),
    ).rejects.toMatchObject({ kind: 'auth', status: 401, message: 'Invalid API key' });
  });
});
