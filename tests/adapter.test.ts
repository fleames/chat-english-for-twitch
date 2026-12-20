import { describe, expect, it } from 'vitest';
import { CHAT_SELECTORS, findChatRoot, isRow, parseRow } from '@/content/chat-adapter';
import {
  EMOTE_ONLY_ROW_HTML,
  LIVE_ROW_HTML,
  SEVENTV_ROW_HTML,
  VOD_ROW_HTML,
  mount,
  mountChat,
} from './fixtures/rows';

function rowFrom(html: string): Element {
  const host = mount(html);
  return (host.firstElementChild as Element).cloneNode(true) as Element;
}

describe('chat adapter', () => {
  it('parses a Twitch live row into text and verbatim parts', () => {
    const host = mount(LIVE_ROW_HTML);
    const row = host.firstElementChild!;
    const parsed = parseRow(row)!;
    expect(parsed.kind).toBe('live');
    expect(parsed.isVod).toBe(false);
    expect(parsed.text).toBe('hola amigos');
    expect(parsed.parts.map((p) => p.type)).toEqual(['text', 'emote', 'text', 'link', 'text', 'mention']);
    expect(parsed.verbatim.map((p) => p.label)).toEqual(['KEKW', 'example.com', '@juan']);
    expect(parsed.body.getAttribute('data-a-target')).toBe('chat-line-message-body');
  });

  it('never reads usernames, badges or tooltips', () => {
    const host = mount(LIVE_ROW_HTML);
    const parsed = parseRow(host.firstElementChild!)!;
    const everything = parsed.parts.map((p) => (p.type === 'text' ? p.text : p.label)).join(' ');
    expect(everything).not.toContain('maria');
    expect(everything).not.toContain('Moderator');
    expect(everything).not.toContain('tooltip');
  });

  it('keeps the signature stable across re-renders and whitespace, and changes on edits', () => {
    const a = parseRow(rowFrom(LIVE_ROW_HTML))!;
    const b = parseRow(rowFrom(LIVE_ROW_HTML.replace('hola ', 'hola   ')))!;
    expect(a.signature).toBe(b.signature);

    const changedText = parseRow(rowFrom(LIVE_ROW_HTML.replace('amigos', 'amigas')))!;
    expect(changedText.signature).not.toBe(a.signature);

    const changedHref = parseRow(rowFrom(LIVE_ROW_HTML.replace('https://example.com', 'https://evil.test')))!;
    expect(changedHref.signature).not.toBe(a.signature);
    // Two hashes plus the length, joined by characters outside base36, keep the fields decodable.
    expect(a.signature.split('-')).toHaveLength(3);
  });

  it('parses a VOD row and strips the leading ":" separator', () => {
    const host = mount(VOD_ROW_HTML);
    const parsed = parseRow(host.firstElementChild!)!;
    expect(parsed.kind).toBe('vod');
    expect(parsed.isVod).toBe(true);
    expect(parsed.text).toBe('hola a todos');
  });

  it('parses a 7TV row including its emote box', () => {
    const host = mount(SEVENTV_ROW_HTML);
    const parsed = parseRow(host.firstElementChild!)!;
    expect(parsed.kind).toBe('seventv');
    expect(parsed.text).toBe('hola que tal');
    expect(parsed.verbatim).toHaveLength(1);
    expect(parsed.verbatim[0]).toMatchObject({ type: 'emote', label: 'Pog' });
    expect(parsed.verbatim[0]!.node.classList.contains('seventv-emote-box')).toBe(true);
  });

  it('returns an empty text for an emote-only row', () => {
    const host = mount(EMOTE_ONLY_ROW_HTML);
    const parsed = parseRow(host.firstElementChild!)!;
    expect(parsed.text).toBe('');
    expect(parsed.verbatim).toHaveLength(2);
  });

  it('rejects non-row elements and row lookalikes', () => {
    const host = mount('<div class="not-a-row">hola amigos</div>');
    expect(isRow(host.firstElementChild!)).toBe(false);
    expect(parseRow(host.firstElementChild!)).toBeNull();
  });

  it('finds the chat root and scroller around the visible rows', () => {
    mountChat([LIVE_ROW_HTML, LIVE_ROW_HTML.replace('hola ', 'bonjour ')]);
    const root = findChatRoot();
    expect(root).not.toBeNull();
    expect(root!.scroller).not.toBeNull();
    expect(root!.root.querySelectorAll(CHAT_SELECTORS.row).length).toBe(2);
  });

  it('returns null when there is no chat', () => {
    mount('<div>nothing</div>');
    expect(findChatRoot()).toBeNull();
  });
});
