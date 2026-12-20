import type { Part, VerbatimPart } from '@/content/chat-adapter';

/**
 * A real placeholder token: `⟦n⟧` with a 1..999 index and no leading zeros. Placeholder indices
 * only ever come from buildSource (1..verbatim count), so longer digit runs are ordinary text and
 * never suffer Number() rounding.
 */
const TOKEN = /⟦([1-9]\d{0,2})⟧/y;
const TOKEN_SOURCE = '⟦([1-9]\\d{0,2})⟧';

export interface SourceBuild {
  source: string;
  verbatim: VerbatimPart[];
}

type Piece = { text: string } | { index: number };

function scan(text: string): Piece[] {
  const out: Piece[] = [];
  let buffer = '';
  const flush = () => {
    if (buffer) {
      out.push({ text: buffer });
      buffer = '';
    }
  };
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '⟦') {
      if (text[i + 1] === '⟦') {
        // `⟦⟦` is an escaped literal opening bracket typed by a viewer.
        buffer += '⟦';
        i += 2;
        continue;
      }
      TOKEN.lastIndex = i;
      const match = TOKEN.exec(text);
      if (match) {
        flush();
        out.push({ index: Number(match[1]) });
        i = TOKEN.lastIndex;
        continue;
      }
    }
    buffer += ch;
    i += 1;
  }
  flush();
  return out;
}

/** Doubles every `⟦` in text a viewer typed so it can never scan as a placeholder. */
function escapeText(text: string): string {
  return text.replaceAll('⟦', '⟦⟦');
}

/** `⟦n⟧` sequences inside decoded literal text, in order; skips runs like `⟦⟦1⟧`. */
function literalTokensIn(text: string): number[] {
  const out: number[] = [];
  const pattern = new RegExp(TOKEN_SOURCE, 'g');
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match.index > 0 && text[match.index - 1] === '⟦') continue;
    out.push(Number(match[1]));
  }
  return out;
}

function literalTokensOf(source: string): number[] {
  const out: number[] = [];
  for (const piece of scan(source)) if ('text' in piece) out.push(...literalTokensIn(piece.text));
  return out;
}

function count(values: number[]): Map<number, number> {
  const map = new Map<number, number>();
  for (const value of values) map.set(value, (map.get(value) ?? 0) + 1);
  return map;
}

/**
 * Text parts stay as text; emotes, mentions and links become 1-based `⟦n⟧` tokens. Every `⟦`
 * typed in the chat text is escaped (`⟦⟦`), so a literal "⟦1⟧" a viewer pastes stays plain text
 * and can never collide with a real placeholder.
 */
export function buildSource(parts: Part[]): SourceBuild {
  const verbatim: VerbatimPart[] = [];
  const pieces: string[] = [];
  for (const part of parts) {
    if (part.type === 'text') {
      const text = escapeText(part.text.trim());
      if (text) pieces.push(text);
    } else {
      verbatim.push(part);
      pieces.push(`⟦${verbatim.length}⟧`);
    }
  }
  return { source: pieces.join(' '), verbatim };
}

/** Every placeholder index in the order it appears (duplicates kept). */
export function placeholderIndexes(text: string): number[] {
  const out: number[] = [];
  for (const piece of scan(text)) if ('index' in piece) out.push(piece.index);
  return out;
}

/** Split a translated string into text chunks (unescaped) and 1-based placeholder indices. */
export function splitTranslation(translated: string): Array<string | number> {
  const normalized = translated.replace(/\s+/g, ' ');
  return scan(normalized).map((piece) => ('index' in piece ? piece.index : piece.text));
}

/**
 * True when the translation honours the source's placeholders: every real placeholder appears at
 * least once; surplus tokens are only allowed up to literal `⟦n⟧` text the viewer typed (a model
 * that collapsed the doubled-bracket escape); and every such literal is accounted for, either
 * preserved as escaped text or as a surplus token. Invented tokens (e.g. `⟦9⟧` on a message with
 * none) fail.
 */
export function verifyPlaceholders(source: string, translated: string): boolean {
  const needs = count(placeholderIndexes(source));
  const seen = count(placeholderIndexes(translated));
  const literals = count(literalTokensOf(source));
  const preserved = count(literalTokensOf(translated));
  for (const [index, wanted] of needs) {
    if ((seen.get(index) ?? 0) < wanted) return false;
  }
  for (const [index, got] of seen) {
    const extra = got - (needs.get(index) ?? 0);
    if (extra > 0 && extra > (literals.get(index) ?? 0)) return false;
  }
  for (const [index, wanted] of literals) {
    const collapsed = Math.max(0, (seen.get(index) ?? 0) - (needs.get(index) ?? 0));
    if ((preserved.get(index) ?? 0) + collapsed < wanted) return false;
  }
  return true;
}

type Role = 'placeholder' | 'literal';

/** How each index's occurrences appeared in the source, in order: real placeholder or typed literal. */
function sourceRoles(source: string): Map<number, Role[]> {
  const roles = new Map<number, Role[]>();
  const push = (index: number, role: Role) => {
    const list = roles.get(index) ?? [];
    list.push(role);
    roles.set(index, list);
  };
  for (const piece of scan(source)) {
    if ('index' in piece) push(piece.index, 'placeholder');
    else for (const index of literalTokensIn(piece.text)) push(index, 'literal');
  }
  return roles;
}

/**
 * Render-ready pieces for a translation that passed verification: text chunks (unescaped) and
 * placeholder indices to clone. When a model collapsed the escape of a typed literal, the extra
 * occurrences become literal text using the order the source had (typed literal before or after
 * the real placeholder), so the viewer's `⟦1⟧` stays text and the emote/link still lands in place.
 */
export function splitTranslationFor(source: string, translated: string): Array<string | number> {
  const roles = sourceRoles(source);
  const needs = count(placeholderIndexes(source));
  const seen = count(placeholderIndexes(translated));
  const templates = new Map<number, Role[]>();
  for (const [index, list] of roles) {
    const need = needs.get(index) ?? 0;
    const extra = Math.max(0, (seen.get(index) ?? 0) - need);
    const template: Role[] = [];
    let literalsTaken = 0;
    for (const role of list) {
      if (role === 'placeholder') template.push('placeholder');
      else if (literalsTaken < extra) {
        template.push('literal');
        literalsTaken += 1;
      }
    }
    templates.set(index, template);
  }
  const out: Array<string | number> = [];
  const cursors = new Map<number, number>();
  for (const piece of scan(translated.replace(/\s+/g, ' '))) {
    if ('text' in piece) {
      out.push(piece.text);
      continue;
    }
    const template = templates.get(piece.index) ?? [];
    const position = cursors.get(piece.index) ?? 0;
    cursors.set(piece.index, position + 1);
    const role =
      template[position] ?? (position < (needs.get(piece.index) ?? 0) ? 'placeholder' : 'literal');
    out.push(role === 'placeholder' ? piece.index : `⟦${piece.index}⟧`);
  }
  return out;
}

/**
 * Strip placeholder tokens for the fallback path; returns which indices were seen and keeps up to
 * the source's typed-literal `⟦n⟧` budget as plain text so the viewer's literal survives a fallback.
 */
export function sanitizeTranslation(translated: string, source = ''): { text: string; used: number[] } {
  const budget = count(literalTokensOf(source));
  let raw = '';
  const used: number[] = [];
  for (const piece of scan(translated)) {
    if ('text' in piece) {
      raw += piece.text;
      continue;
    }
    used.push(piece.index);
    const left = budget.get(piece.index) ?? 0;
    if (left > 0) {
      budget.set(piece.index, left - 1);
      raw += `⟦${piece.index}⟧`;
    }
  }
  return { text: raw.replace(/\s+/g, ' ').trim(), used };
}
