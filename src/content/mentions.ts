import type { ParsedRow } from './chat-adapter';

const LOGIN_RE = /^[a-z0-9_]{2,25}$/;

/** Words that appear around account labels and must never be mistaken for a login. */
const NOISE_WORDS = new Set(
  `avatar profile account menu user username display name image photo picture settings logout log out
  logged signed in as the a an of for your you din dit dine min side indstillinger bruger profil billede
  indlogget som konto twitch prime gaming notifications whispers inbox channel home browse search`
    .split(/\s+/)
    .filter(Boolean),
);

/** Lowercased login without a leading @; tolerant of display-name casing. */
export function normalizeLogin(value: string | null | undefined): string {
  return String(value ?? '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
}

/**
 * Pulls a plausible Twitch login out of labels such as "ak666's avatar", "@ak666" or
 * "Logged in as ak666". Returns null for generic labels like "Account menu".
 */
export function extractLogin(text: string | null | undefined): string | null {
  const stripped = String(text ?? '')
    .replace(/['’]s\b/gi, ' ')
    .replace(/[^A-Za-z0-9_@]+/g, ' ')
    .trim();
  if (!stripped) return null;
  for (const token of stripped.split(/\s+/)) {
    const candidate = token.replace(/^@+/, '').toLowerCase();
    if (candidate.length < 3 || candidate.length > 25) continue;
    if (NOISE_WORDS.has(candidate)) continue;
    if (/^\d+$/.test(candidate)) continue;
    if (!/^[a-z0-9_]+$/.test(candidate)) continue;
    return candidate;
  }
  return null;
}

export function isLogin(value: string | null | undefined): boolean {
  return LOGIN_RE.test(normalizeLogin(value));
}

/**
 * Best-effort detection of the signed-in Twitch login from the page:
 * a readable `login` cookie, then the top-right account button (data attribute, label, avatar alt).
 */
export function detectSelfLogin(doc: Document): string | null {
  try {
    const cookie = /(?:^|;\s*)login=([A-Za-z0-9_]{2,25})(?:;|$)/.exec(doc.cookie || '');
    if (cookie?.[1] && isLogin(cookie[1]) && !NOISE_WORDS.has(cookie[1].toLowerCase())) {
      return cookie[1].toLowerCase();
    }
  } catch {
    // document.cookie can be unavailable in exotic contexts
  }

  const toggle = doc.querySelector('[data-a-target="user-menu-toggle"]');
  if (!toggle) return null;

  const candidates: string[] = [];
  for (const attr of ['data-a-user', 'data-user', 'aria-label', 'title']) {
    const value = toggle.getAttribute(attr);
    if (value) candidates.push(value);
  }
  for (const img of Array.from(toggle.querySelectorAll('img[alt]'))) {
    candidates.push(img.getAttribute('alt') ?? '');
  }
  for (const el of Array.from(
    toggle.querySelectorAll('[data-a-target*="display-name"], [class*="DisplayName"], [class*="displayName"]'),
  )) {
    if (el.textContent) candidates.push(el.textContent);
  }

  for (const candidate of candidates) {
    const login = extractLogin(candidate);
    if (login) return login;
  }
  return null;
}

/** True when the message mentions the given login, either as a Twitch mention pill or as plain "@login". */
export function mentionsLogin(parsed: Pick<ParsedRow, 'text' | 'verbatim'>, login: string): boolean {
  const wanted = normalizeLogin(login);
  if (!wanted) return false;

  for (const part of parsed.verbatim) {
    if (part.type !== 'mention') continue;
    const label = normalizeLogin(part.label).replace(/[^a-z0-9_]+$/, '');
    if (label === wanted) return true;
  }

  const escaped = wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9_])@${escaped}(?![A-Za-z0-9_])`, 'i').test(parsed.text);
}

/** Author login of a chat row, from Twitch's data attribute or the visible username. */
export function authorOfRow(row: Element): string | null {
  const raw =
    row.getAttribute('data-user') ??
    row.getAttribute('data-a-user') ??
    row.querySelector('[data-a-target="chat-message-username"]')?.textContent ??
    row.querySelector('.seventv-chat-user-username')?.textContent ??
    row.querySelector('.video-chat__message-author')?.textContent ??
    null;
  const login = normalizeLogin(raw);
  return login || null;
}
