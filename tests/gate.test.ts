import { describe, expect, it } from 'vitest';
import { checkGate, looksEnglish, preGate } from '@/content/gate';
import { parseRow, type ParsedRow } from '@/content/chat-adapter';
import { LIVE_ROW_HTML, mount } from './fixtures/rows';

function row(html: string): ParsedRow {
  const host = mount(html);
  return parseRow(host.firstElementChild!)!;
}

function live(text: string): ParsedRow {
  return row(
    LIVE_ROW_HTML.replace(/<div data-a-target="chat-line-message-body"[\s\S]*?<\/div>\s*<\/div>\s*$/,
      `<div data-a-target="chat-line-message-body" class="chat-line__message-body"><span class="text-fragment" data-a-target="chat-message-text">${text}</span></div></div>`),
  );
}

const settingsBase = { mutedWords: [] as string[], skipCommands: true, onlyLanguages: [] as string[] };

describe('preGate', () => {
  it('skips emote-only rows', () => {
    expect(preGate({ ...row(LIVE_ROW_HTML), text: '' }, settingsBase)).toEqual({ ok: false, reason: 'empty' });
  });

  it('skips commands when enabled, keeps them when disabled', () => {
    expect(preGate(live('!drop'), settingsBase)).toEqual({ ok: false, reason: 'command' });
    expect(preGate(live('!drop'), { ...settingsBase, skipCommands: false })).toEqual({ ok: false, reason: 'short' });
  });

  it('skips single Latin tokens but not non-Latin tokens', () => {
    expect(preGate(live('gg'), settingsBase)).toEqual({ ok: false, reason: 'short' });
    expect(preGate(live('KEKW'), settingsBase)).toEqual({ ok: false, reason: 'short' });
    expect(preGate(live('ありがとう'), settingsBase).ok).toBe(true);
  });

  it('skips muted words', () => {
    expect(preGate(live('hola amigos'), { ...settingsBase, mutedWords: ['amigos'] })).toEqual({
      ok: false,
      reason: 'muted',
    });
  });

  it('passes ordinary foreign text', () => {
    expect(preGate(live('hola amigos como estan'), settingsBase)).toEqual({ ok: true });
  });
});

describe('looksEnglish', () => {
  it('recognizes common English function words', () => {
    expect(looksEnglish('hello everyone how are you')).toBe(true);
    expect(looksEnglish('this is the best stream ever')).toBe(true);
    expect(looksEnglish('thank you')).toBe(true);
    expect(looksEnglish('hello everyone')).toBe(true);
    expect(looksEnglish('hola amigos como estan')).toBe(false);
    expect(looksEnglish('bonjour a tous')).toBe(false);
  });

  it('does not mistake short Spanish or Italian lines for English', () => {
    const foreign = [
      'no me gusta',
      'no me digas',
      'no me digas que no',
      'no me parece',
      'no me importa',
      'sei come me',
      'fai come me',
      'no me',
      'no me va a gustar',
      'no me va a dar',
      'si no me va a',
      'no so come fare',
      'come come',
      'a mi no me gusta eso',
      'no me gusta nada a mi',
      'a mi no me gusta',
    ];
    for (const line of foreign) expect(looksEnglish(line), line).toBe(false);
  });
});

describe('checkGate', () => {
  const detectEs = async () => ({ lang: 'es', confidence: 0.93 });

  it('accepts a confidently detected Latin language', async () => {
    expect(await checkGate(live('hola amigos'), settingsBase, detectEs, { allowUnknown: false })).toEqual({
      ok: true,
      lang: 'es',
    });
  });

  it('skips English before calling the detector', async () => {
    let called = 0;
    const result = await checkGate(
      live('hello everyone how are you'),
      settingsBase,
      async () => {
        called += 1;
        return { lang: 'en', confidence: 0.99 };
      },
      { allowUnknown: true },
    );
    expect(result).toEqual({ ok: false, reason: 'english' });
    expect(called).toBe(0);
  });

  it('trusts a confident English detection', async () => {
    const result = await checkGate(
      live('hello everyone'),
      settingsBase,
      async () => ({ lang: 'en', confidence: 0.96 }),
      { allowUnknown: true },
    );
    expect(result).toEqual({ ok: false, reason: 'english' });
  });

  it('does not trust a shaky short detection', async () => {
    const result = await checkGate(
      live('buenos dias amigos'),
      settingsBase,
      async () => ({ lang: 'es', confidence: 0.8 }),
      { allowUnknown: true },
    );
    expect(result).toEqual({ ok: true, lang: null });
    const strict = await checkGate(
      live('buenos dias amigos'),
      settingsBase,
      async () => ({ lang: 'es', confidence: 0.8 }),
      { allowUnknown: false },
    );
    expect(strict).toEqual({ ok: false, reason: 'unknown' });
  });

  it('accepts a confident long detection', async () => {
    expect(
      await checkGate(
        live('buenos dias amigos como estan todos hoy'),
        settingsBase,
        async () => ({ lang: 'es', confidence: 0.8 }),
        { allowUnknown: false },
      ),
    ).toEqual({ ok: true, lang: 'es' });
  });

  it('guesses non-Latin scripts without a detector', async () => {
    let called = 0;
    const result = await checkGate(
      live('ありがとう'),
      settingsBase,
      async () => {
        called += 1;
        return null;
      },
      { allowUnknown: false },
    );
    expect(result).toEqual({ ok: true, lang: 'ja' });
    expect(called).toBe(0);
  });

  it('applies the only-languages filter', async () => {
    const result = await checkGate(
      live('hola amigos'),
      { ...settingsBase, onlyLanguages: ['fr'] },
      detectEs,
      { allowUnknown: true },
    );
    expect(result).toEqual({ ok: false, reason: 'language-filter' });
  });

  it('survives a detector that throws', async () => {
    const result = await checkGate(
      live('buenos dias amigos'),
      settingsBase,
      async () => {
        throw new Error('nope');
      },
      { allowUnknown: true },
    );
    expect(result).toEqual({ ok: true, lang: null });
  });

  it('lets common short foreign lines through to the gate', async () => {
    const detect = async () => null;
    for (const text of [
      'no me gusta',
      'no me digas',
      'no me parece',
      'no me importa',
      'sei come me',
      'fai come me',
      'no me va a gustar',
      'no so come fare',
      'a mi no me gusta eso',
    ]) {
      expect(await checkGate(live(text), settingsBase, detect, { allowUnknown: true }), text).toEqual({
        ok: true,
        lang: null,
      });
    }
  });
});
