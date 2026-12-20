import type { Settings } from '@/shared/settings';
import { guessFromScript, normalizeLang, scriptOf } from '@/shared/languages';
import type { ParsedRow } from './chat-adapter';

export type PreGateReason = 'empty' | 'command' | 'short' | 'muted';

export function preGate(
  parsed: Pick<ParsedRow, 'text'>,
  settings: Pick<Settings, 'mutedWords' | 'skipCommands'>,
): { ok: boolean; reason?: PreGateReason } {
  const text = parsed.text.trim();
  if (!text || !/\p{L}/u.test(text)) return { ok: false, reason: 'empty' };
  if (settings.skipCommands && /^!\S+$/.test(text)) return { ok: false, reason: 'command' };

  const hasWhitespace = /\s/.test(text);
  const hasNonLatin = /(?!\p{Script=Latin})\p{L}/u.test(text);
  if (!hasWhitespace && !hasNonLatin) return { ok: false, reason: 'short' };

  const lower = text.toLowerCase();
  for (const word of settings.mutedWords) {
    const needle = word.trim().toLowerCase();
    if (needle && lower.includes(needle)) return { ok: false, reason: 'muted' };
  }
  return { ok: true };
}

const ENGLISH_STOPWORDS = new Set(
  `the be to of and a in that have i it for not on with he as you do at this but his by from they we say her she or an will my one all would there their what so up out if about who get which go me when make can like time no just him know take people into year your good some could them see other than then now look only come its over think also back after use two how our work first well way even new want because any these give day most us hello everyone hey hi yes yeah please thanks thank wow very really is are was were am been being has had does did doing don't doesn't didn't isn't aren't wasn't weren't i'm you're we're they're it's that's what's`.split(
    /\s+/,
  ),
);

/** English function words that are also ordinary words in Spanish, Italian, Portuguese, French or German. */
const SHARED_STOPWORDS = new Set(`a an am as can come do go has he in me no on or so to us was will`.split(/\s+/));

function latinTokens(text: string): string[] {
  return text.toLowerCase().match(/[a-z']+/g) ?? [];
}

/**
 * English function-word heuristic; only fires on words it recognizes. Spanish, Italian, Portuguese,
 * French and German share plenty of short function words with English ("a", "no", "me", "so",
 * "come", "do", "in", "on", "or", "was", "will", ...), so those are never evidence; only distinct
 * English-leaning stopwords count, and a 2-word line needs both of its words to be among them.
 */
export function looksEnglish(text: string): boolean {
  const tokens = latinTokens(text);
  if (tokens.length < 2) return false;
  let hits = 0;
  const distinct = new Set<string>();
  for (const token of tokens) {
    if (SHARED_STOPWORDS.has(token) || !ENGLISH_STOPWORDS.has(token)) continue;
    hits += 1;
    distinct.add(token);
  }
  if (tokens.length === 2) return hits === 2 && distinct.size === 2;
  return hits >= 3 && distinct.size >= 3 && hits / tokens.length >= 0.5;
}

export type GateDetector = (text: string) => Promise<{ lang: string; confidence: number } | null>;

export type GateResult =
  | { ok: true; lang: string | null }
  | { ok: false; reason: 'english' | 'language-filter' | 'unknown' };

export interface GateOptions {
  /** True when the configured engine can auto-detect the source language (cloud NMT or LLM). */
  allowUnknown: boolean;
}

export async function checkGate(
  parsed: Pick<ParsedRow, 'text'>,
  settings: Pick<Settings, 'onlyLanguages'>,
  detect: GateDetector,
  options: GateOptions,
): Promise<GateResult> {
  const text = parsed.text;
  const script = scriptOf(text);
  let lang: string | null = null;
  let confidence = 0;

  if (script !== 'latin' && script !== 'other') {
    lang = guessFromScript(text);
    confidence = 0.95;
  } else {
    if (looksEnglish(text)) return { ok: false, reason: 'english' };

    try {
      const detected = await detect(text);
      if (detected?.lang) {
        lang = normalizeLang(detected.lang);
        confidence = detected.confidence ?? 0;
      }
    } catch {
      lang = null;
    }

    const words = text.split(/\s+/).filter(Boolean).length;
    const need = words <= 3 ? 0.9 : 0.7;
    if (lang && lang === 'en' && confidence >= 0.5) return { ok: false, reason: 'english' };
    if (lang === 'en') lang = null;
    if (lang && confidence < need) lang = null;
  }

  const only = settings.onlyLanguages.map(normalizeLang).filter(Boolean);

  if (!lang) {
    if (!options.allowUnknown) return { ok: false, reason: 'unknown' };
    if (only.length) return { ok: false, reason: 'language-filter' };
    return { ok: true, lang: null };
  }

  if (only.length && !only.includes(lang)) return { ok: false, reason: 'language-filter' };
  return { ok: true, lang };
}
