export const CHAT_SELECTORS = Object.freeze({
  liveRow: 'div.chat-line__message[data-a-target="chat-line-message"]',
  vodRow: 'div.video-chat__message',
  seventvRow: 'div.seventv-message',
  row: 'div.chat-line__message[data-a-target="chat-line-message"], div.video-chat__message, div.seventv-message',
  liveBody: '[data-a-target="chat-line-message-body"]',
  seventvBody: '.seventv-chat-message-body',
  textFragment: '[data-a-target="chat-message-text"], .text-fragment, .text-token',
  mention: '[data-a-target="chat-message-mention"], .mention-fragment, .mention-token',
  link: 'a[href]',
  emoteBox: '.seventv-emote-box',
  skip: [
    '.bttv-tooltip',
    '[role="tooltip"]',
    '.chat-line__username-container',
    '.chat-badge',
    '[data-a-target="chat-message-username"]',
    '.video-chat__message-author',
    '.seventv-chat-user',
    '.seventv-reply-part',
    '.seventv-chat-message-buttons',
    '.cxe-line',
    '[data-cxe-ui]',
  ].join(', '),
  messageContainer: '[data-test-selector="chat-scrollable-area__message-container"]',
  scroller: '[data-a-target="chat-scroller"]',
});

export type VerbatimPart =
  | { type: 'emote'; label: string; node: Element }
  | { type: 'mention'; label: string; node: Element }
  | { type: 'link'; label: string; node: Element };

export type TextPart = { type: 'text'; text: string };
export type Part = TextPart | VerbatimPart;

export type RowKind = 'live' | 'vod' | 'seventv';

export interface ParsedRow {
  row: Element;
  body: Element;
  parts: Part[];
  verbatim: VerbatimPart[];
  text: string;
  signature: string;
  isVod: boolean;
  kind: RowKind;
}

export function isRow(el: Element): boolean {
  return el.matches(CHAT_SELECTORS.row);
}

export function isRowVisible(el: Element): boolean {
  if (!el.isConnected) return false;
  const check = (el as Element & { checkVisibility?: (opts?: Record<string, boolean>) => boolean }).checkVisibility;
  if (typeof check === 'function') {
    try {
      return check.call(el, { visibilityProperty: true, checkVisibilityCSS: true });
    } catch {
      // fall through to geometry
    }
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

export function getMessageBody(row: Element): Element | null {
  if (row.matches(CHAT_SELECTORS.seventvRow)) {
    return row.querySelector(CHAT_SELECTORS.seventvBody);
  }
  if (row.matches(CHAT_SELECTORS.liveRow)) {
    const body = row.querySelector(CHAT_SELECTORS.liveBody);
    if (body) return body;
  }
  const fragments = Array.from(row.querySelectorAll(CHAT_SELECTORS.textFragment));
  if (!fragments.length) return null;
  const firstFragment = fragments[0]!;
  let body: Element | null = firstFragment.parentElement;
  while (body && body !== row && !fragments.every((fragment) => body!.contains(fragment))) {
    body = body.parentElement;
  }
  return body;
}

function collectParts(node: Element, parts: Part[], inText: boolean): void {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3 /* TEXT_NODE */) {
      if (inText) parts.push({ type: 'text', text: (child as Text).data });
      continue;
    }
    if (child.nodeType !== 1 /* ELEMENT_NODE */) continue;
    const el = child as Element;
    if (el.matches(CHAT_SELECTORS.skip)) continue;
    if (el.matches(CHAT_SELECTORS.emoteBox)) {
      const label = Array.from(el.querySelectorAll('img[alt]'))
        .map((img) => (img.getAttribute('alt') || '').trim())
        .filter(Boolean)
        .join(' ');
      if (label) parts.push({ type: 'emote', label, node: el.cloneNode(true) as Element });
      continue;
    }
    if (el.tagName === 'IMG') {
      const label = (el.getAttribute('alt') || '').trim();
      if (label) parts.push({ type: 'emote', label, node: el.cloneNode(false) as Element });
      continue;
    }
    if (el.matches(CHAT_SELECTORS.mention)) {
      parts.push({ type: 'mention', label: el.textContent?.trim() || '', node: el.cloneNode(true) as Element });
      continue;
    }
    if (el.matches(CHAT_SELECTORS.link)) {
      const href = el.getAttribute('href') || '';
      const label = el.textContent?.trim() || href || 'link';
      parts.push({ type: 'link', label, node: el.cloneNode(true) as Element });
      continue;
    }
    collectParts(el, parts, inText || el.matches(CHAT_SELECTORS.textFragment));
  }
}

function normalizeParts(raw: Part[], isVod: boolean): Part[] {
  const parts: Part[] = [];
  for (const part of raw) {
    const last = parts[parts.length - 1];
    if (part.type === 'text' && last?.type === 'text') last.text += part.text;
    else if (part.type === 'text') parts.push({ type: 'text', text: part.text });
    else parts.push(part);
  }
  for (const part of parts) {
    if (part.type === 'text') part.text = part.text.replace(/\s+/g, ' ');
  }
  const first = parts[0];
  const last = parts[parts.length - 1];
  if (first?.type === 'text') {
    first.text = (isVod ? first.text.replace(/^\s*:\s*/, '') : first.text).trimStart();
  }
  if (last?.type === 'text') last.text = last.text.trimEnd();
  return parts.filter((part) => part.type !== 'text' || part.text.length > 0);
}

function fnv1a(text: string, seed = 0x811c9dc5): number {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Stable content id: text, emote/mention labels and link hrefs; whitespace-insensitive. */
export function signatureOf(parts: Part[]): string {
  const raw = parts
    .map((part) => {
      if (part.type === 'text') return part.text.replace(/\s+/g, ' ').trim();
      const href = part.type === 'link' ? part.node.getAttribute('href') || '' : '';
      return `\u001f${part.type}:${part.label}:${href}\u001f`;
    })
    .join('');
  // A single 32-bit FNV-1a value collides after roughly 70k messages (birthday bound), and a
  // collision serves one message's cached translation for another. Two differently seeded passes
  // plus the length give ~64 bits of key while staying short enough for a dataset attribute. Hyphen
  // separators are outside base36, so the three fields stay uniquely decodable.
  const first = fnv1a(raw);
  const second = fnv1a(raw, 0x9e3779b9 ^ raw.length);
  return `${first.toString(36)}-${second.toString(36)}-${raw.length.toString(36)}`;
}

export function parseRow(row: Element): ParsedRow | null {
  if (!isRow(row)) return null;
  const kind: RowKind = row.matches(CHAT_SELECTORS.seventvRow)
    ? 'seventv'
    : row.matches(CHAT_SELECTORS.vodRow)
      ? 'vod'
      : 'live';
  const isVod = kind === 'vod';
  const body = getMessageBody(row);
  if (!body) return null;
  const raw: Part[] = [];
  collectParts(body, raw, kind === 'seventv' || body.matches(CHAT_SELECTORS.textFragment));
  const parts = normalizeParts(raw, isVod);
  if (!parts.length) return null;

  const text = parts
    .filter((part): part is TextPart => part.type === 'text')
    .map((part) => part.text.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    row,
    body,
    parts,
    verbatim: parts.filter((part): part is VerbatimPart => part.type !== 'text'),
    text,
    signature: signatureOf(parts),
    isVod,
    kind,
  };
}

function findScroller(fromEl: Element): Element | null {
  const known = fromEl.closest(CHAT_SELECTORS.scroller);
  if (known) return known;
  let el = fromEl.parentElement;
  while (el && el !== document.body) {
    const overflowY = getComputedStyle(el).overflowY;
    if (overflowY === 'auto' || overflowY === 'scroll') return el;
    el = el.parentElement;
  }
  return null;
}

/** The visible chat's scroll container (the element to observe), following 7TV's visible chat. */
export function findChatRoot(): { root: Element; scroller: Element | null } | null {
  const rows = document.querySelectorAll(CHAT_SELECTORS.row);
  if (!rows.length) return null;
  const firstRow = rows[0]!;
  const visible = Array.from(rows).find((row) => isRowVisible(row)) ?? firstRow;
  const scroller = findScroller(visible);
  const root = scroller ?? visible.closest(CHAT_SELECTORS.messageContainer) ?? visible.parentElement;
  return root ? { root, scroller } : null;
}
