import { describe, expect, it } from 'vitest';
import {
  buildSource,
  placeholderIndexes,
  sanitizeTranslation,
  splitTranslation,
  splitTranslationFor,
  verifyPlaceholders,
} from '@/shared/placeholders';
import type { Part } from '@/content/chat-adapter';

function el(tag = 'span'): Element {
  const node = document.createElement(tag);
  if (tag === 'img') node.setAttribute('alt', 'KEKW');
  if (tag === 'a') node.setAttribute('href', 'https://example.com');
  return node;
}

const parts: Part[] = [
  { type: 'text', text: 'hola ' },
  { type: 'emote', label: 'KEKW', node: el('img') },
  { type: 'text', text: ' amigos ' },
  { type: 'link', label: 'example.com', node: el('a') },
  { type: 'text', text: ' ' },
  { type: 'mention', label: '@juan', node: el('span') },
];

describe('placeholders', () => {
  it('builds a source string with 1-based placeholders and verbatim parts in order', () => {
    const { source, verbatim } = buildSource(parts);
    expect(source).toBe('hola ⟦1⟧ amigos ⟦2⟧ ⟦3⟧');
    expect(verbatim.map((p) => p.type)).toEqual(['emote', 'link', 'mention']);
    expect(verbatim.map((p) => p.label)).toEqual(['KEKW', 'example.com', '@juan']);
  });

  it('builds a plain source when there are no verbatim parts', () => {
    expect(buildSource([{ type: 'text', text: '  hola  amigos ' }]).source).toBe('hola  amigos');
  });

  it('splits a translation into text chunks and 1-based indices', () => {
    expect(splitTranslation('hello ⟦1⟧ friends ⟦2⟧!')).toEqual(['hello ', 1, ' friends ', 2, '!']);
    expect(splitTranslation('⟦1⟧ here')).toEqual([1, ' here']);
    expect(splitTranslation('plain text')).toEqual(['plain text']);
    expect(splitTranslation('')).toEqual([]);
  });

  it('normalizes whitespace inside split chunks', () => {
    expect(splitTranslation('hello   ⟦1⟧\n friends')).toEqual(['hello ', 1, ' friends']);
  });

  it('lists placeholder indexes', () => {
    expect(placeholderIndexes('a ⟦2⟧ b ⟦1⟧ c')).toEqual([2, 1]);
    expect(placeholderIndexes('none')).toEqual([]);
  });

  it('verifies each placeholder appears exactly once, in any order', () => {
    expect(verifyPlaceholders('hola ⟦1⟧ amigos ⟦2⟧', 'hi ⟦2⟧ friends ⟦1⟧')).toBe(true);
    expect(verifyPlaceholders('hola ⟦1⟧ amigos ⟦2⟧', 'hi ⟦1⟧ friends')).toBe(false);
    expect(verifyPlaceholders('hola ⟦1⟧ amigos ⟦2⟧', 'hi ⟦1⟧ friends ⟦1⟧')).toBe(false);
    expect(verifyPlaceholders('hola ⟦1⟧ amigos ⟦2⟧', 'hi ⟦1⟧ friends ⟦2⟧ ⟦3⟧')).toBe(false);
    expect(verifyPlaceholders('plain', 'plain translated')).toBe(true);
    expect(verifyPlaceholders('plain', 'hi ⟦9⟧')).toBe(false);
  });

  it('sanitizes placeholder-hostile output without throwing', () => {
    expect(sanitizeTranslation('hi ⟦1⟧ friends ⟦9⟧')).toEqual({ text: 'hi friends', used: [1, 9] });
    expect(sanitizeTranslation('⟦2⟧⟦1⟧')).toEqual({ text: '', used: [2, 1] });
  });

  it('treats literal brace text in a message as plain text, never as a placeholder', () => {
    const literal = buildSource([{ type: 'text', text: 'utilise {{1}} ici' }]);
    expect(literal.source).toBe('utilise {{1}} ici');
    expect(placeholderIndexes(literal.source)).toEqual([]);
    expect(verifyPlaceholders(literal.source, 'use {{1}} here')).toBe(true);
    expect(splitTranslation('use {{1}} here')).toEqual(['use {{1}} here']);

    const mixed = buildSource([
      { type: 'text', text: 'hola {{1}} ' },
      { type: 'emote', label: 'KEKW', node: el('img') },
    ]);
    expect(mixed.source).toBe('hola {{1}} ⟦1⟧');
    expect(placeholderIndexes(mixed.source)).toEqual([1]);
    expect(verifyPlaceholders(mixed.source, 'hello {{2}} ⟦1⟧')).toBe(true);
  });

  it('escapes literal bracket tokens typed in a message so they stay plain text', () => {
    const literal = buildSource([{ type: 'text', text: 'check ⟦1⟧ now' }]);
    expect(literal.source).toBe('check ⟦⟦1⟧ now');
    expect(placeholderIndexes(literal.source)).toEqual([]);
    expect(verifyPlaceholders(literal.source, 'mira ⟦⟦1⟧ ahora')).toBe(true);
    expect(splitTranslation('mira ⟦⟦1⟧ ahora')).toEqual(['mira ⟦1⟧ ahora']);
    // A model that collapses the escape back to a single bracket is still accepted: the token is
    // budgeted as the literal it came from and renders as text instead of a placeholder.
    expect(verifyPlaceholders(literal.source, 'mira ⟦1⟧ ahora')).toBe(true);
    // Tokens the message never contained stay invalid.
    expect(verifyPlaceholders(literal.source, 'mira ⟦9⟧ ahora')).toBe(false);

    const mixed = buildSource([
      { type: 'text', text: 'check ⟦1⟧ now ' },
      { type: 'emote', label: 'KEKW', node: el('img') },
    ]);
    expect(mixed.source).toBe('check ⟦⟦1⟧ now ⟦1⟧');
    expect(placeholderIndexes(mixed.source)).toEqual([1]);
    expect(verifyPlaceholders(mixed.source, 'check ⟦⟦1⟧ now ⟦1⟧')).toBe(true);
    expect(splitTranslation('check ⟦⟦1⟧ now ⟦1⟧')).toEqual(['check ⟦1⟧ now ', 1]);
    expect(verifyPlaceholders(mixed.source, 'check ⟦1⟧ now ⟦1⟧')).toBe(true); // one emote + one collapsed literal
    expect(verifyPlaceholders(mixed.source, 'check ⟦1⟧ now ⟦1⟧ ⟦1⟧')).toBe(false); // two collapsed literals, only one typed

    expect(buildSource([{ type: 'text', text: '⟦⟦' }]).source).toBe('⟦⟦⟦⟦');
    expect(placeholderIndexes('⟦⟦⟦⟦')).toEqual([]);
    expect(splitTranslation('⟦⟦⟦⟦')).toEqual(['⟦⟦']);
  });

  it('does not accept leading-zero or non-canonical tokens as placeholders', () => {
    expect(splitTranslation('⟦01⟧ and ⟦1⟧')).toEqual(['⟦01⟧ and ', 1]);
    expect(placeholderIndexes('⟦01⟧ ⟦1⟧ ⟦0⟧')).toEqual([1]);
    expect(verifyPlaceholders('hola ⟦1⟧', 'hi ⟦01⟧')).toBe(false);
    expect(sanitizeTranslation('hi ⟦01⟧ ⟦1⟧')).toEqual({ text: 'hi ⟦01⟧', used: [1] });
  });

  it('rejects a dropped real placeholder even when a matching literal token remains', () => {
    const mixed = buildSource([
      { type: 'text', text: 'check ⟦1⟧ now ' },
      { type: 'emote', label: 'KEKW', node: el('img') },
    ]);
    expect(mixed.source).toBe('check ⟦⟦1⟧ now ⟦1⟧');
    expect(verifyPlaceholders(mixed.source, 'check ⟦1⟧ now')).toBe(false); // literal collapsed, emote dropped
    expect(verifyPlaceholders(mixed.source, 'check ⟦⟦1⟧ now')).toBe(false); // literal kept, emote dropped
  });

  it('does not over-count a doubled-bracket literal as placeholder budget', () => {
    const source = buildSource([{ type: 'text', text: 'typed ⟦⟦1⟧ here' }]).source;
    expect(source).toBe('typed ⟦⟦⟦⟦1⟧ here');
    expect(verifyPlaceholders(source, 'wrote ⟦1⟧ here')).toBe(false);
    expect(verifyPlaceholders(source, 'wrote ⟦⟦⟦⟦1⟧ here')).toBe(true);
  });

  it('keeps long digit runs as text instead of parsing lossy placeholder indices', () => {
    expect(splitTranslation('⟦9007199254740993⟧')).toEqual(['⟦9007199254740993⟧']);
    expect(splitTranslation(`⟦${'9'.repeat(400)}⟧`)).toEqual([`⟦${'9'.repeat(400)}⟧`]);
    expect(placeholderIndexes('⟦9007199254740993⟧ ⟦1⟧ ⟦1000⟧ ⟦999⟧')).toEqual([1, 999]);
    expect(sanitizeTranslation('hi ⟦9007199254740993⟧ ⟦1⟧')).toEqual({
      text: 'hi ⟦9007199254740993⟧',
      used: [1],
    });
  });

  it('assigns collapsed literal tokens by source order when rendering', () => {
    const mixed = buildSource([
      { type: 'text', text: 'check ⟦1⟧ now ' },
      { type: 'emote', label: 'KEKW', node: el('img') },
    ]);
    expect(splitTranslationFor(mixed.source, 'check ⟦1⟧ now ⟦1⟧')).toEqual(['check ', '⟦1⟧', ' now ', 1]);
    expect(splitTranslationFor(mixed.source, 'check ⟦⟦1⟧ now ⟦1⟧')).toEqual(['check ⟦1⟧ now ', 1]);

    const plain = buildSource([{ type: 'text', text: 'check ⟦1⟧ now' }]);
    expect(splitTranslationFor(plain.source, 'mira ⟦1⟧ ahora')).toEqual(['mira ', '⟦1⟧', ' ahora']);
  });

  it('keeps typed literal text in the sanitize fallback when the source declares it', () => {
    const mixed = buildSource([
      { type: 'text', text: 'check ⟦1⟧ now ' },
      { type: 'emote', label: 'KEKW', node: el('img') },
    ]);
    expect(sanitizeTranslation('check ⟦1⟧ now ⟦1⟧ ⟦1⟧', mixed.source)).toEqual({
      text: 'check ⟦1⟧ now',
      used: [1, 1, 1],
    });
    // Without source context the fallback keeps its old strip-every-token contract.
    expect(sanitizeTranslation('check ⟦1⟧ now ⟦1⟧ ⟦1⟧').text).toBe('check now');
  });
});
