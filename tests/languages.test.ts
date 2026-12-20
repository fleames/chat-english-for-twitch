import { describe, expect, it } from 'vitest';
import { guessFromScript, langLabel, normalizeLang, sameLang, scriptOf } from '@/shared/languages';

describe('languages', () => {
  it('detects scripts', () => {
    expect(scriptOf('こんにちは')).toBe('kana');
    expect(scriptOf('안녕하세요')).toBe('hangul');
    expect(scriptOf('你好世界')).toBe('han');
    expect(scriptOf('Привет мир')).toBe('cyrillic');
    expect(scriptOf('مرحبا')).toBe('arabic');
    expect(scriptOf('שלום')).toBe('hebrew');
    expect(scriptOf('नमस्ते')).toBe('devanagari');
    expect(scriptOf('สวัสดี')).toBe('thai');
    expect(scriptOf('γεια σου')).toBe('greek');
    expect(scriptOf('hola amigos')).toBe('latin');
  });

  it('guesses a language from the script, kana winning over han', () => {
    expect(guessFromScript('こんにちは世界')).toBe('ja');
    expect(guessFromScript('안녕하세요')).toBe('ko');
    expect(guessFromScript('你好世界')).toBe('zh');
    expect(guessFromScript('Привет')).toBe('ru');
    expect(guessFromScript('مرحبا')).toBe('ar');
    expect(guessFromScript('bonjour')).toBeNull();
  });

  it('normalizes and compares tags', () => {
    expect(normalizeLang('EN-us')).toBe('en');
    expect(normalizeLang('zh-Hant')).toBe('zh');
    expect(normalizeLang('und')).toBe('');
    expect(normalizeLang(undefined)).toBe('');
    expect(sameLang('en-US', 'en')).toBe(true);
    expect(sameLang('es', 'en')).toBe(false);
    expect(sameLang('', '')).toBe(false);
  });

  it('names languages', () => {
    expect(langLabel('es')).toBe('Spanish');
    expect(langLabel('ja')).toBe('Japanese');
    expect(langLabel('xx')).toBe('XX');
  });
});
