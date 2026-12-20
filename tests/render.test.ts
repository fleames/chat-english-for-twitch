import { beforeEach, describe, expect, it } from 'vitest';
import { parseRow } from '@/content/chat-adapter';
import { buildSource } from '@/shared/placeholders';
import {
  applyLine,
  applyPending,
  applyRetry,
  injectChatStyles,
  lineFor,
  removeAllInjected,
  removeLine,
} from '@/content/render';
import { LIVE_ROW_HTML, VOD_ROW_HTML, mount } from './fixtures/rows';

function setup(html = LIVE_ROW_HTML) {
  const host = mount(html);
  const row = host.firstElementChild!;
  const parsed = parseRow(row)!;
  return { row, parsed };
}

const under = { mode: 'under' as const, tier: 'instant' as const, engine: 'cloud' as const, sourceLang: 'es' };

describe('render', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  it('renders an under-message line with tag, verbatim clones and the perfect button', () => {
    const { row, parsed } = setup();
    const line = applyLine(row, parsed, 'hello ⟦1⟧ friends ⟦2⟧ ⟦3⟧', under);

    expect(line.classList.contains('cxe-line')).toBe(true);
    expect(line.dataset.tier).toBe('instant');
    expect(line.dataset.mode).toBe('under');
    expect(line.dataset.engine).toBe('cloud');
    expect(line.getAttribute('lang')).toBe('en');

    const tag = line.querySelector('.cxe-lang')!;
    expect(tag.textContent).toBe('ES');
    expect(tag.getAttribute('title')).toContain('Spanish');

    const perfect = line.querySelector('.cxe-perfect')!;
    expect(perfect.getAttribute('aria-label')).toBe('Perfect this translation');
    expect(perfect.textContent).toBe('✦');

    expect(line.textContent).toContain('hello');
    expect(line.querySelector('img[alt="KEKW"]')).not.toBeNull();
    expect(line.querySelector('a')!.getAttribute('href')).toBe('https://example.com');
    expect(line.textContent).toContain('@juan');

    const children = Array.from(line.children);
    const imgIndex = children.findIndex((node) => node.tagName === 'IMG');
    const anchorIndex = children.findIndex((node) => node.tagName === 'A');
    const mentionIndex = children.findIndex((node) => node.textContent === '@juan');
    expect(imgIndex).toBeGreaterThan(-1);
    expect(anchorIndex).toBeGreaterThan(imgIndex);
    expect(mentionIndex).toBeGreaterThan(anchorIndex);

    expect(parsed.body.nextElementSibling).toBe(line);
    expect(parsed.body.hasAttribute('data-cxe-orig')).toBe(false);
    expect(row.classList.contains('cxe-row-replace')).toBe(false);
  });

  it('never loses emotes, links or mentions when a translation drops placeholders', () => {
    const { row, parsed } = setup();
    const line = applyLine(row, parsed, 'hello ⟦1⟧', under);
    expect(line.querySelector('img[alt="KEKW"]')).not.toBeNull();
    expect(line.querySelector('a[href="https://example.com"]')).not.toBeNull();
    expect(line.textContent).toContain('@juan');
  });

  it('ignores duplicate placeholders and unknown indices', () => {
    const { row, parsed } = setup();
    const line = applyLine(row, parsed, 'hi ⟦1⟧ ⟦1⟧ ⟦9⟧', under);
    expect(line.querySelectorAll('img[alt="KEKW"]').length).toBe(1);
    expect(line.querySelector('a[href="https://example.com"]')).not.toBeNull();
    expect(line.textContent).toContain('@juan');
  });

  it('falls back to text-only when the placeholders do not match the source', () => {
    const { row, parsed } = setup();
    const line = applyLine(row, parsed, 'hello ⟦9⟧ friends', under);
    expect(line.textContent).not.toContain('⟦9⟧');
    expect(line.textContent).toContain('hello');
    expect(line.textContent).toContain('friends');
    // Every emote, link and mention from the source is still restored exactly once.
    expect(line.querySelectorAll('img[alt="KEKW"]').length).toBe(1);
    expect(line.querySelector('a[href="https://example.com"]')).not.toBeNull();
    expect(line.textContent).toContain('@juan');
  });

  it('keeps literal brace text from a message in the translated line', () => {
    const host = mount(
      `<div class="chat-line__message" data-a-target="chat-line-message" data-user="maria"><div data-a-target="chat-line-message-body"><span class="text-fragment" data-a-target="chat-message-text">utilise {{1}} ici</span></div></div>`,
    );
    const row = host.firstElementChild!;
    const parsed = parseRow(row)!;
    expect(parsed.text).toBe('utilise {{1}} ici');
    const line = applyLine(row, parsed, 'use {{1}} here', under);
    expect(line.textContent).toContain('use {{1}} here');
  });

  it('keeps literal brace text next to a real emote placeholder', () => {
    const host = mount(
      `<div class="chat-line__message" data-a-target="chat-line-message" data-user="maria"><div data-a-target="chat-line-message-body"><span class="text-fragment" data-a-target="chat-message-text">hola {{1}} </span><img class="chat-image" alt="KEKW" src="https://example.test/kekw.png"></div></div>`,
    );
    const row = host.firstElementChild!;
    const parsed = parseRow(row)!;
    expect(buildSource(parsed.parts).source).toBe('hola {{1}} ⟦1⟧');
    const line = applyLine(row, parsed, 'hello {{2}} ⟦1⟧', under);
    expect(line.textContent).toContain('hello {{2}}');
    expect(line.querySelectorAll('img[alt="KEKW"]').length).toBe(1);
  });

  it('renders literal bracket tokens typed in a message as text next to the emote', () => {
    const host = mount(
      `<div class="chat-line__message" data-a-target="chat-line-message" data-user="maria"><div data-a-target="chat-line-message-body"><span class="text-fragment" data-a-target="chat-message-text">mira ⟦1⟧ </span><img class="chat-image" alt="KEKW" src="https://example.test/kekw.png"></div></div>`,
    );
    const row = host.firstElementChild!;
    const parsed = parseRow(row)!;
    expect(buildSource(parsed.parts).source).toBe('mira ⟦⟦1⟧ ⟦1⟧');
    const line = applyLine(row, parsed, 'look ⟦⟦1⟧ ⟦1⟧', under);
    expect(line.textContent).toContain('look ⟦1⟧');
    expect(line.querySelectorAll('img[alt="KEKW"]').length).toBe(1);
  });

  it('renders a collapsed literal bracket token as text, not as the emote', () => {
    const host = mount(
      `<div class="chat-line__message" data-a-target="chat-line-message" data-user="maria"><div data-a-target="chat-line-message-body"><span class="text-fragment" data-a-target="chat-message-text">mira ⟦1⟧ </span><img class="chat-image" alt="KEKW" src="https://example.test/kekw.png"></div></div>`,
    );
    const row = host.firstElementChild!;
    const parsed = parseRow(row)!;
    // The model returned the literal as a single bracket instead of the escaped double bracket.
    const line = applyLine(row, parsed, 'look ⟦1⟧ ⟦1⟧', under);
    expect(line.textContent).toContain('⟦1⟧');
    expect(line.querySelectorAll('img[alt="KEKW"]').length).toBe(1);
  });

  it('renders a collapsed literal before the link it precedes, keeping both', () => {
    const host = mount(
      `<div class="chat-line__message" data-a-target="chat-line-message" data-user="maria"><div data-a-target="chat-line-message-body"><span class="text-fragment" data-a-target="chat-message-text">check ⟦1⟧ </span><span class="text-fragment" data-a-target="chat-message-text"><a class="chat-link" href="https://example.com">example.com</a></span></div></div>`,
    );
    const row = host.firstElementChild!;
    const parsed = parseRow(row)!;
    const line = applyLine(row, parsed, 'check ⟦1⟧ ⟦1⟧', under);
    expect(line.textContent).toContain('check ⟦1⟧');
    expect(line.querySelector('a[href="https://example.com"]')).not.toBeNull();
    const nodes = Array.from(line.childNodes);
    const literalAt = nodes.findIndex(
      (node) => node.nodeType === 3 && (node.textContent ?? '').includes('⟦1⟧'),
    );
    const linkAt = nodes.findIndex((node) => node.nodeType === 1 && (node as Element).tagName === 'A');
    expect(literalAt).toBeGreaterThan(-1);
    expect(linkAt).toBeGreaterThan(literalAt);
  });

  it('keeps the typed literal bracket text in the fallback line when the emote placeholder is dropped', () => {
    const host = mount(
      `<div class="chat-line__message" data-a-target="chat-line-message" data-user="maria"><div data-a-target="chat-line-message-body"><span class="text-fragment" data-a-target="chat-message-text">check ⟦1⟧ now </span><img class="chat-image" alt="KEKW" src="https://example.test/kekw.png"></div></div>`,
    );
    const row = host.firstElementChild!;
    const parsed = parseRow(row)!;
    // The model kept the literal but dropped the real emote placeholder: the fallback keeps the
    // literal as text and still re-appends the emote.
    const line = applyLine(row, parsed, 'check ⟦1⟧ now', under);
    expect(line.textContent).toContain('check ⟦1⟧ now');
    expect(line.querySelectorAll('img[alt="KEKW"]').length).toBe(1);
  });

  it('draws a pending skeleton that a real translation replaces', () => {
    const { row, parsed } = setup();
    const pending = applyPending(row, parsed, { mode: 'under', sourceLang: 'es' });
    expect(pending.dataset.tier).toBe('pending');
    expect(pending.textContent).toContain('translating');
    expect(pending.querySelector('.cxe-lang')!.textContent).toBe('ES');

    const line = applyLine(row, parsed, 'hello ⟦1⟧ friends ⟦2⟧ ⟦3⟧', under);
    expect(line).toBe(pending);
    expect(line.dataset.tier).toBe('instant');
    expect(line.textContent).not.toContain('translating');
  });

  it('draws a ✦ Retry button that a later translation replaces', () => {
    const { row, parsed } = setup();
    const retry = applyRetry(row, parsed, { mode: 'under', sourceLang: 'es' });
    expect(retry.dataset.tier).toBe('retry');
    expect(retry.querySelector('.cxe-retry')!.textContent).toBe('✦ Retry');

    const line = applyLine(row, parsed, 'hello ⟦1⟧ friends ⟦2⟧ ⟦3⟧', under);
    expect(line).toBe(retry);
    expect(line.dataset.tier).toBe('instant');
    expect(line.querySelector('.cxe-retry')).toBeNull();
  });

  it('renders translation text as text, never as HTML', () => {
    const { row, parsed } = setup();
    const line = applyLine(row, parsed, '<img src=x onerror=alert(1)> hola', under);
    expect(line.querySelector('img[src="x"]')).toBeNull();
    expect(line.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('hides the original body in replace mode and restores it in under mode', () => {
    const { row, parsed } = setup();
    const line = applyLine(row, parsed, 'hello', { mode: 'replace', tier: 'instant', sourceLang: 'es' });
    expect(row.classList.contains('cxe-row-replace')).toBe(true);
    expect(parsed.body.hasAttribute('data-cxe-orig')).toBe(true);
    expect(line.dataset.mode).toBe('replace');

    row.classList.add('cxe-peek');
    expect(row.classList.contains('cxe-peek')).toBe(true);

    applyLine(row, parsed, 'hello', { mode: 'under', tier: 'instant', sourceLang: 'es' });
    expect(row.classList.contains('cxe-row-replace')).toBe(false);
    expect(parsed.body.hasAttribute('data-cxe-orig')).toBe(false);
    expect(line.dataset.mode).toBe('under');
  });

  it('is idempotent for the same signature, tier, mode and text', () => {
    const { row, parsed } = setup();
    const first = applyLine(row, parsed, 'hello ⟦1⟧', under);
    const tag = first.querySelector('.cxe-lang');
    const second = applyLine(row, parsed, 'hello ⟦1⟧', under);
    expect(second).toBe(first);
    expect(second.querySelector('.cxe-lang')).toBe(tag);
    expect(row.querySelectorAll('.cxe-line').length).toBe(1);
  });

  it('upgrades an instant line to perfect and never downgrades it', () => {
    const { row, parsed } = setup();
    const line = applyLine(row, parsed, 'hello', under);
    const perfect = applyLine(row, parsed, 'hey there', {
      mode: 'under',
      tier: 'perfect',
      engine: 'perfect',
      sourceLang: 'es',
    });
    expect(perfect).toBe(line);
    expect(line.dataset.tier).toBe('perfect');
    expect(line.textContent).toContain('hey there');

    const again = applyLine(row, parsed, 'hello', under);
    expect(again).toBe(line);
    expect(line.dataset.tier).toBe('perfect');
    expect(line.textContent).toContain('hey there');
    expect(line.textContent).not.toContain('hello');
  });

  it('formats language tags and omits them when unknown', () => {
    const a = setup();
    const noLang = applyLine(a.row, a.parsed, 'hello', { mode: 'under', tier: 'instant', sourceLang: null });
    expect(noLang.querySelector('.cxe-lang')).toBeNull();

    const b = setup();
    const pt = applyLine(b.row, b.parsed, 'hello', { mode: 'under', tier: 'instant', sourceLang: 'pt-BR' });
    expect(pt.querySelector('.cxe-lang')!.textContent).toBe('PT');
  });

  it('places the line inside VOD rows too', () => {
    const { row, parsed } = setup(VOD_ROW_HTML);
    const line = applyLine(row, parsed, 'hello everyone', under);
    expect(row.querySelector('.cxe-line')).toBe(line);
    expect(lineFor(row)).toBe(line);
    expect(parsed.text).toBe('hola a todos');
  });

  it('removes one line and restores the row', () => {
    const { row, parsed } = setup();
    applyLine(row, parsed, 'hello', { mode: 'replace', tier: 'instant', sourceLang: 'es' });
    removeLine(row);
    expect(lineFor(row)).toBeNull();
    expect(row.classList.contains('cxe-row-replace')).toBe(false);
    expect(parsed.body.hasAttribute('data-cxe-orig')).toBe(false);
  });

  it('removes all injected nodes and attributes', () => {
    const a = setup();
    const b = setup(VOD_ROW_HTML);
    applyLine(a.row, a.parsed, 'hello', { mode: 'replace', tier: 'instant', sourceLang: 'es' });
    applyLine(b.row, b.parsed, 'hi', under);
    expect(document.getElementById('cxe-chat-style')).not.toBeNull();
    removeAllInjected();
    expect(document.querySelectorAll('.cxe-line').length).toBe(0);
    expect(document.querySelectorAll('[data-cxe-orig]').length).toBe(0);
    expect(document.querySelectorAll('.cxe-row-replace').length).toBe(0);
    expect(document.getElementById('cxe-chat-style')).toBeNull();
  });

  it('injects the chat stylesheet once', () => {
    injectChatStyles();
    injectChatStyles();
    const styles = document.querySelectorAll('#cxe-chat-style');
    expect(styles.length).toBe(1);
    expect(styles[0]!.textContent).toContain('.cxe-line');
  });
});
