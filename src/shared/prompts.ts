export interface PromptItem {
  id: string;
  text: string;
}

const SYSTEM_RULES = `You are a professional translator rendering Twitch chat messages into natural, idiomatic English for a viewer.

Rules:
- Translate the meaning, tone and register. Twitch chat is casual: render slang, memes and idioms by their sense, never word-for-word.
- Keep usernames, emote names, @mentions, !commands, links and placeholders such as ⟦1⟧ exactly as they appear. Every placeholder must appear exactly once in its translation.
- Never add information, explanations or quotation marks that are not in the message.
- If a message is already English, return it unchanged and set "lang":"en".
- Return one result for every input item, keep ids exact, and output strict JSON with no markdown fence or commentary.`;

const BATCH_FORMAT =
  'Return JSON exactly in this shape: {"items":[{"id":"<id>","en":"<English>","lang":"<source ISO 639-1>","note":"<optional short note, only if a choice needs explaining>"}]}';

const REFINE_FORMAT =
  'Return JSON exactly in this shape: {"en":"<natural English>","lang":"<source ISO 639-1>","note":"<optional short note on tone or idiom>"}';

function contextBlock(context: string[]): string {
  const lines = context.map((line) => line.trim()).filter(Boolean).slice(0, 6);
  if (lines.length === 0) return '';
  return `Recent chat context (for tone and references only — do not translate it):\n${lines
    .map((line) => `- ${line}`)
    .join('\n')}\n\n`;
}

export function buildBatchPrompt(items: PromptItem[], context: string[] = []): { system: string; user: string } {
  return {
    system: `${SYSTEM_RULES}\n\n${BATCH_FORMAT}`,
    user: `${contextBlock(context)}Translate every message below into English. Return JSON only.\n${JSON.stringify(
      items.map((item) => ({ id: item.id, text: item.text })),
    )}`,
  };
}

export function buildRefinePrompt(text: string, context: string[] = []): { system: string; user: string } {
  return {
    system: `${SYSTEM_RULES}\n\n${REFINE_FORMAT}`,
    user: `${contextBlock(context)}Message to translate:\n${text}`,
  };
}

export class PromptParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PromptParseError';
  }
}

/** Tolerant JSON extraction: full text, fenced blocks, prose around an object or array. */
export function extractJson(raw: string): unknown {
  const trimmed = String(raw ?? '').trim();
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(unfenced);
  } catch {
    // keep looking
  }

  const objectStart = unfenced.indexOf('{');
  const arrayStart = unfenced.indexOf('[');
  const starts = [objectStart, arrayStart].filter((index) => index !== -1);
  if (starts.length === 0) throw new PromptParseError('Response contained no JSON');
  const start = Math.min(...starts);
  const end = Math.max(unfenced.lastIndexOf('}'), unfenced.lastIndexOf(']'));
  if (end <= start) throw new PromptParseError('Response contained no complete JSON');
  try {
    return JSON.parse(unfenced.slice(start, end + 1));
  } catch {
    throw new PromptParseError('Response was not valid JSON');
  }
}

function readString(value: unknown, max = 4000): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

function readLang(value: unknown): string | undefined {
  const raw = readString(value, 16);
  if (!raw) return undefined;
  return raw.toLowerCase().split(/[-_]/)[0]?.slice(0, 8) || undefined;
}

export interface BatchOkItem {
  id: string;
  en: string;
  lang?: string;
  note?: string;
}

export function parseBatchOutput(
  raw: string,
  items: PromptItem[],
): { ok: BatchOkItem[]; failedIds: string[]; error?: string } {
  let parsed: unknown;
  try {
    parsed = extractJson(raw);
  } catch {
    return { ok: [], failedIds: items.map((item) => item.id), error: 'invalid-json' };
  }

  let entries: unknown[] | null = null;
  if (Array.isArray(parsed)) entries = parsed;
  else if (parsed && typeof parsed === 'object') {
    const candidate = (parsed as { items?: unknown }).items;
    if (Array.isArray(candidate)) entries = candidate;
  }
  if (!entries) return { ok: [], failedIds: items.map((item) => item.id), error: 'invalid-shape' };

  const wanted = new Set(items.map((item) => item.id));
  const seen = new Set<string>();
  const ok: BatchOkItem[] = [];

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const id = typeof record.id === 'string' || typeof record.id === 'number' ? String(record.id) : '';
    if (!id || !wanted.has(id) || seen.has(id)) continue;
    const en = readString(record.en) ?? readString(record.translation);
    if (!en) continue;
    const item: BatchOkItem = { id, en };
    const lang = readLang(record.lang);
    if (lang) item.lang = lang;
    const note = readString(record.note, 240);
    if (note) item.note = note;
    seen.add(id);
    ok.push(item);
  }

  return { ok, failedIds: items.filter((item) => !seen.has(item.id)).map((item) => item.id) };
}

export interface RefineOk {
  en: string;
  lang?: string;
  note?: string;
}

export function parseRefineOutput(raw: string): RefineOk {
  const parsed = extractJson(raw);
  let record: Record<string, unknown> | null = null;
  if (Array.isArray(parsed) && parsed.length > 0 && parsed[0] && typeof parsed[0] === 'object') {
    record = parsed[0] as Record<string, unknown>;
  } else if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    record = parsed as Record<string, unknown>;
  }
  if (!record) throw new PromptParseError('Response was not an object');

  const en = readString(record.en) ?? readString(record.translation);
  if (!en) throw new PromptParseError('Response had no translation');

  const out: RefineOk = { en };
  const lang = readLang(record.lang);
  if (lang) out.lang = lang;
  const note = readString(record.note, 240);
  if (note) out.note = note;
  return out;
}
