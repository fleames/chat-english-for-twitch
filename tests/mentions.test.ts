import { afterEach, describe, expect, it } from 'vitest';
import { authorOfRow, detectSelfLogin, extractLogin, mentionsLogin, normalizeLogin } from '@/content/mentions';
import type { ParsedRow } from '@/content/chat-adapter';

function parsed(text: string, mentions: string[] = []): Pick<ParsedRow, 'text' | 'verbatim'> {
  return {
    text,
    verbatim: mentions.map((label) => ({ type: 'mention', label, node: document.createElement('span') })),
  };
}

afterEach(() => {
  document.body.innerHTML = '';
  document.cookie = 'login=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
});

describe('mention helpers', () => {
  it('normalizes logins', () => {
    expect(normalizeLogin('  @@MysTicBlizard ')).toBe('mysticblizard');
    expect(normalizeLogin(null)).toBe('');
  });

  it('extracts a login from avatar and label text without false positives', () => {
    expect(extractLogin("ak666's avatar")).toBe('ak666');
    expect(extractLogin('@ak666')).toBe('ak666');
    expect(extractLogin('Logged in as ak666')).toBe('ak666');
    expect(extractLogin('Account menu')).toBeNull();
    expect(extractLogin('Twitch account menu')).toBeNull();
    expect(extractLogin('Din konto')).toBeNull();
    expect(extractLogin('')).toBeNull();
  });

  it('reads the login from a readable cookie', () => {
    document.cookie = 'login=Ak666; path=/';
    expect(detectSelfLogin(document)).toBe('ak666');
  });

  it('falls back to the account button avatar text', () => {
    document.body.innerHTML =
      '<button data-a-target="user-menu-toggle" aria-label="Account menu"><img alt="Roommate_99\'s avatar" src="x"></button>';
    expect(detectSelfLogin(document)).toBe('roommate_99');
  });

  it('returns null when nothing identifies the user', () => {
    document.body.innerHTML = '<button data-a-target="user-menu-toggle" aria-label="Account menu"></button>';
    expect(detectSelfLogin(document)).toBeNull();
  });

  it('spots mention pills and plain @text mentions', () => {
    expect(mentionsLogin(parsed('hola @Juan', ['@Juan']), 'juan')).toBe(true);
    expect(mentionsLogin(parsed('hola @Juan', ['@Juan']), 'maria')).toBe(false);
    expect(mentionsLogin(parsed('hey @juan, look'), 'juan')).toBe(true);
    expect(mentionsLogin(parsed('hey @juanita look'), 'juan')).toBe(false);
    expect(mentionsLogin(parsed('email me at bob@juan.com'), 'juan')).toBe(false);
  });

  it('reads the author from a row', () => {
    const row = document.createElement('div');
    row.setAttribute('data-user', 'Maria');
    expect(authorOfRow(row)).toBe('maria');
    const withSpan = document.createElement('div');
    withSpan.innerHTML = '<span data-a-target="chat-message-username">MysTicBlizard</span>';
    expect(authorOfRow(withSpan)).toBe('mysticblizard');
  });
});
