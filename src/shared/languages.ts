export type Script =
  | 'kana'
  | 'hangul'
  | 'han'
  | 'cyrillic'
  | 'arabic'
  | 'hebrew'
  | 'devanagari'
  | 'thai'
  | 'greek'
  | 'latin'
  | 'other';

const KANA = /[\u3040-\u30ff\u31f0-\u31ff\uff66-\uff9f]/;
const HANGUL = /[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/;
const HAN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const CYRILLIC = /[\u0400-\u04ff]/;
const ARABIC = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]/;
const HEBREW = /[\u0590-\u05ff]/;
const DEVANAGARI = /[\u0900-\u097f]/;
const THAI = /[\u0e00-\u0e7f]/;
const GREEK = /[\u0370-\u03ff]/;
const LATIN = /\p{Script=Latin}/u;

export function scriptOf(text: string): Script {
  if (KANA.test(text)) return 'kana';
  if (HANGUL.test(text)) return 'hangul';
  if (HAN.test(text)) return 'han';
  if (CYRILLIC.test(text)) return 'cyrillic';
  if (ARABIC.test(text)) return 'arabic';
  if (HEBREW.test(text)) return 'hebrew';
  if (DEVANAGARI.test(text)) return 'devanagari';
  if (THAI.test(text)) return 'thai';
  if (GREEK.test(text)) return 'greek';
  if (LATIN.test(text)) return 'latin';
  return 'other';
}

/** A best-effort source language from the writing system. Latin script returns null. */
export function guessFromScript(text: string): string | null {
  switch (scriptOf(text)) {
    case 'kana':
      return 'ja';
    case 'hangul':
      return 'ko';
    case 'han':
      return 'zh';
    case 'cyrillic':
      return 'ru';
    case 'arabic':
      return 'ar';
    case 'hebrew':
      return 'he';
    case 'devanagari':
      return 'hi';
    case 'thai':
      return 'th';
    case 'greek':
      return 'el';
    default:
      return null;
  }
}

/** Base language subtag: "EN-us" → "en", "zh-Hant" → "zh", "und" → "". */
export function normalizeLang(tag: unknown): string {
  const base = String(tag ?? '')
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];
  return !base || base === 'und' ? '' : base;
}

export function sameLang(a: unknown, b: unknown): boolean {
  const na = normalizeLang(a);
  const nb = normalizeLang(b);
  return !!na && na === nb;
}

const LABELS: Record<string, string> = {
  af: 'Afrikaans',
  ar: 'Arabic',
  az: 'Azerbaijani',
  bg: 'Bulgarian',
  bn: 'Bengali',
  ca: 'Catalan',
  cs: 'Czech',
  da: 'Danish',
  de: 'German',
  el: 'Greek',
  en: 'English',
  es: 'Spanish',
  et: 'Estonian',
  eu: 'Basque',
  fa: 'Persian',
  fi: 'Finnish',
  fil: 'Filipino',
  fr: 'French',
  gl: 'Galician',
  he: 'Hebrew',
  hi: 'Hindi',
  hr: 'Croatian',
  hu: 'Hungarian',
  id: 'Indonesian',
  it: 'Italian',
  ja: 'Japanese',
  ka: 'Georgian',
  kk: 'Kazakh',
  ko: 'Korean',
  lt: 'Lithuanian',
  lv: 'Latvian',
  ms: 'Malay',
  nl: 'Dutch',
  no: 'Norwegian',
  pl: 'Polish',
  pt: 'Portuguese',
  ro: 'Romanian',
  ru: 'Russian',
  sk: 'Slovak',
  sl: 'Slovenian',
  sq: 'Albanian',
  sr: 'Serbian',
  sv: 'Swedish',
  sw: 'Swahili',
  ta: 'Tamil',
  te: 'Telugu',
  th: 'Thai',
  tr: 'Turkish',
  uk: 'Ukrainian',
  ur: 'Urdu',
  vi: 'Vietnamese',
  zh: 'Chinese',
};

export function langLabel(code: unknown): string {
  const base = normalizeLang(code);
  if (!base) return '';
  return LABELS[base] ?? base.toUpperCase();
}
