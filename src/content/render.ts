import type { ParsedRow } from './chat-adapter';
import { langLabel, normalizeLang } from '@/shared/languages';
import { buildSource, sanitizeTranslation, splitTranslationFor, verifyPlaceholders } from '@/shared/placeholders';
import type { DisplayMode } from '@/shared/settings';

export interface LineOptions {
  mode: DisplayMode;
  tier: 'instant' | 'perfect';
  engine?: 'ondevice' | 'cloud' | 'perfect' | undefined;
  sourceLang?: string | null;
  textScale?: number;
  reduceMotion?: boolean;
}

export const LINE_CLASS = 'cxe-line';
export const RETRY_CLASS = 'cxe-retry';
const STYLE_ID = 'cxe-chat-style';
const HIDDEN_ATTR = 'data-cxe-orig';

const CHAT_CSS = `
.${LINE_CLASS} {
  --cxe-accent: #fa1e4e;
  position: relative;
  display: block;
  margin: 3px 0 2px;
  padding-left: 10px;
  font-size: calc(0.92em * var(--cxe-scale, 1));
  line-height: 1.45;
  opacity: 0.86;
  overflow-wrap: anywhere;
  user-select: text;
  white-space: pre-wrap;
}
.${LINE_CLASS}::before {
  content: '';
  position: absolute;
  left: 0;
  top: 2px;
  bottom: 2px;
  width: 2px;
  border-radius: 1px;
  background: linear-gradient(180deg, var(--cxe-accent), rgba(250, 30, 78, 0.3));
}
.${LINE_CLASS}[data-tier="perfect"] { --cxe-accent: #ff5c7a; opacity: 0.94; }
.${LINE_CLASS}[data-tier="pending"] { opacity: 0.62; }
.${LINE_CLASS}[data-tier="retry"] { opacity: 0.9; }
.${LINE_CLASS} .cxe-pending { font-style: italic; }
.${LINE_CLASS} .cxe-retry {
  display: inline-block;
  padding: 1px 6px;
  border: 1px solid rgba(250, 30, 78, 0.45);
  border-radius: 4px;
  background: transparent;
  color: #fa1e4e;
  font: 600 0.86em/1.4 ui-monospace, "JetBrains Mono", monospace;
  cursor: pointer;
}
.${LINE_CLASS} .cxe-retry:hover { background: rgba(250, 30, 78, 0.12); }
.${LINE_CLASS}[data-mode="replace"] { margin-top: 0; font-size: calc(1em * var(--cxe-scale, 1)); opacity: 0.97; }
.${LINE_CLASS} .cxe-lang {
  display: inline-block;
  margin-right: 6px;
  font: 600 10px/1.4 ui-monospace, "JetBrains Mono", monospace;
  letter-spacing: 0.05em;
  opacity: 0.72;
  vertical-align: 1px;
}
.${LINE_CLASS} .cxe-perfect {
  display: inline-block;
  margin-left: 4px;
  padding: 0 3px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #fa1e4e;
  font-size: 0.9em;
  line-height: 1.2;
  cursor: pointer;
  opacity: 0;
  transition: opacity 120ms ease, transform 120ms ease;
}
.${LINE_CLASS}:hover .cxe-perfect,
.${LINE_CLASS} .cxe-perfect:focus-visible { opacity: 1; }
.${LINE_CLASS} .cxe-perfect:hover { transform: scale(1.15); }
.${LINE_CLASS}[data-reduce="true"] .cxe-perfect { transition: none; }
.${LINE_CLASS} img { vertical-align: middle; }
.cxe-row-replace:not(.cxe-peek) [${HIDDEN_ATTR}] { display: none !important; }
.cxe-row-replace.cxe-peek .${LINE_CLASS} { display: none !important; }
@keyframes cxe-mention-flash {
  0% { background-color: rgba(250, 30, 78, 0.3); }
  100% { background-color: rgba(250, 30, 78, 0); }
}
.cxe-row-mention { animation: cxe-mention-flash 1.8s ease-out 1; border-radius: 6px; }
@media (prefers-reduced-motion: reduce) {
  .${LINE_CLASS} .cxe-perfect { transition: none; }
  .cxe-row-mention { animation: none; box-shadow: inset 2px 0 0 #fa1e4e; }
}
`;

export function injectChatStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CHAT_CSS;
  (document.head ?? document.documentElement).append(style);
}

export function lineFor(row: Element): HTMLElement | null {
  return row.querySelector<HTMLElement>(`.${LINE_CLASS}`);
}

export function removeLine(row: Element): void {
  lineFor(row)?.remove();
  row.classList.remove('cxe-row-replace', 'cxe-peek');
  for (const el of Array.from(row.querySelectorAll(`[${HIDDEN_ATTR}]`))) el.removeAttribute(HIDDEN_ATTR);
}

export function removeAllInjected(): void {
  for (const el of Array.from(document.querySelectorAll(`.${LINE_CLASS}`))) el.remove();
  for (const el of Array.from(document.querySelectorAll(`[${HIDDEN_ATTR}]`))) el.removeAttribute(HIDDEN_ATTR);
  for (const el of Array.from(document.querySelectorAll('.cxe-row-replace, .cxe-peek, .cxe-row-mention'))) {
    el.classList.remove('cxe-row-replace', 'cxe-peek', 'cxe-row-mention');
  }
  document.getElementById(STYLE_ID)?.remove();
}

export interface PendingOptions {
  mode: DisplayMode;
  sourceLang?: string | null | undefined;
  textScale?: number | undefined;
  reduceMotion?: boolean | undefined;
}

function freshLine(row: Element): HTMLElement {
  const existing = lineFor(row);
  if (existing) return existing;
  const line = document.createElement('div');
  line.className = LINE_CLASS;
  line.dataset.cxe = 'line';
  line.setAttribute('lang', 'en');
  return line;
}

function styleLine(line: HTMLElement, parsed: ParsedRow, options: PendingOptions): void {
  const scale = Math.min(1.25, Math.max(0.85, (options.textScale ?? 100) / 100));
  if (line.dataset.scale !== String(scale)) {
    line.style.setProperty('--cxe-scale', String(scale));
    line.dataset.scale = String(scale);
  }
  line.dataset.reduce = options.reduceMotion ? 'true' : 'false';
  if (parsed.body.parentElement && parsed.body.nextElementSibling !== line) {
    parsed.body.after(line);
  }
}

/**
 * The `✦ translating…` line shown while a Perfect-AI-only setup waits for the model. Never replaces
 * a real translation that is already on screen.
 */
export function applyPending(row: Element, parsed: ParsedRow, options: PendingOptions): HTMLElement {
  injectChatStyles();
  const existing = lineFor(row);
  if (existing && (existing.dataset.tier === 'instant' || existing.dataset.tier === 'perfect')) return existing;

  const line = freshLine(row);
  const langCode = normalizeLang(options.sourceLang ?? '');
  const key = `${parsed.signature}|pending|${options.mode}|${langCode}`;
  if (line.dataset.key !== key) {
    line.replaceChildren();
    if (langCode && langCode !== 'en') {
      const tag = document.createElement('span');
      tag.className = 'cxe-lang';
      tag.textContent = langCode.toUpperCase();
      line.append(tag);
    }
    const pending = document.createElement('span');
    pending.className = 'cxe-pending';
    pending.textContent = '✦ translating…';
    line.append(pending);
    line.dataset.key = key;
  }
  line.dataset.tier = 'pending';
  line.dataset.mode = options.mode;
  delete line.dataset.engine;
  styleLine(line, parsed, options);
  return line;
}

/** The `✦ Retry` button the row shows when no translation could be produced. */
export function applyRetry(row: Element, parsed: ParsedRow, options: PendingOptions): HTMLElement {
  injectChatStyles();
  const existing = lineFor(row);
  if (existing && existing.dataset.tier === 'instant') return existing;

  const line = freshLine(row);
  line.replaceChildren();
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = RETRY_CLASS;
  retry.textContent = '✦ Retry';
  retry.setAttribute('aria-label', 'Retry translation');
  retry.title = 'Retry the AI translation';
  line.append(retry);
  line.dataset.tier = 'retry';
  line.dataset.mode = options.mode;
  line.dataset.key = `${parsed.signature}|retry|${options.mode}`;
  delete line.dataset.engine;
  styleLine(line, parsed, options);
  return line;
}

/**
 * Draws (or updates) the English line inside a chat row. Idempotent: the same
 * signature/tier/mode/text does not rewrite the DOM. Placeholders become cloned
 * emote/mention/link nodes; anything missing from a hostile translation is
 * appended rather than lost. A perfect line is never downgraded by an instant one.
 */
export function applyLine(
  row: Element,
  parsed: ParsedRow,
  translated: string,
  options: LineOptions,
): HTMLElement {
  injectChatStyles();

  let line = lineFor(row);
  if (line && line.dataset.tier === 'perfect' && options.tier === 'instant') return line;

  // Contract: every placeholder must appear exactly once, otherwise draw the text-only fallback so
  // stray or duplicated tokens (⟦9⟧, ⟦1⟧ twice) never reach the page.
  const { source } = buildSource(parsed.parts);
  const valid = verifyPlaceholders(source, translated);
  const drawable = valid ? translated : sanitizeTranslation(translated, source).text;
  const segments = valid ? splitTranslationFor(source, translated) : [drawable];

  const langCode = normalizeLang(options.sourceLang ?? '');
  const key = `${parsed.signature}|${options.tier}|${options.mode}|${langCode}|${drawable}`;

  if (!line) {
    line = document.createElement('div');
    line.className = LINE_CLASS;
    line.dataset.cxe = 'line';
    line.setAttribute('lang', 'en');
  }

  if (line.dataset.key !== key) {
    line.replaceChildren();

    if (langCode && langCode !== 'en') {
      const tag = document.createElement('span');
      tag.className = 'cxe-lang';
      tag.textContent = langCode.toUpperCase();
      tag.title = `Translated from ${langLabel(langCode)}`;
      line.append(tag);
    }

    const used = new Set<number>();
    for (const segment of segments) {
      if (typeof segment === 'string') {
        line.append(segment);
      } else if (segment >= 1 && segment <= parsed.verbatim.length && !used.has(segment)) {
        used.add(segment);
        line.append(parsed.verbatim[segment - 1]!.node.cloneNode(true));
      } else {
        // Out-of-range or repeated index: show the token as text rather than dropping the words.
        line.append(`⟦${segment}⟧`);
      }
    }

    parsed.verbatim.forEach((part, index) => {
      if (!used.has(index + 1)) line.append(' ', part.node.cloneNode(true));
    });

    const perfect = document.createElement('button');
    perfect.type = 'button';
    perfect.className = 'cxe-perfect';
    perfect.setAttribute('aria-label', 'Perfect this translation');
    perfect.title = 'Perfect English';
    perfect.textContent = '✦';
    line.append(perfect);

    line.dataset.key = key;
    line.dataset.sig = parsed.signature;
  }

  line.dataset.tier = options.tier;
  line.dataset.mode = options.mode;
  if (options.engine) line.dataset.engine = options.engine;
  else delete line.dataset.engine;

  styleLine(line, parsed, options);

  if (options.mode === 'replace') {
    row.classList.add('cxe-row-replace');
    if (!parsed.body.hasAttribute(HIDDEN_ATTR)) parsed.body.setAttribute(HIDDEN_ATTR, '');
  } else {
    row.classList.remove('cxe-row-replace', 'cxe-peek');
    for (const el of Array.from(row.querySelectorAll(`[${HIDDEN_ATTR}]`))) el.removeAttribute(HIDDEN_ATTR);
  }

  return line;
}
