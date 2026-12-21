/** Takes what could identify a person out of addresses and folder paths. */
import type { Redact } from '../errors';
import { PRESETS } from '../providers/presets';

/** A slash or backslash, also as written inside a web or file address. */
const SLASH = '(?:[\\\\/]|%5c|%2f)+';
/** The start of a word. The last letter of "%5C" is not part of the word. */
const WORD_START = '(?<=^|[^a-z]|%[0-9a-f]{2})';
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Writes the home folder as "~". The user's name is also hidden after "Users" or
 * "home" (short and encoded forms included) and wherever it stands on its own.
 */
export function homeHider(home: string): Redact {
  const parts = home.split(/[\\/]+/).filter(Boolean);
  const name = parts.at(-1);
  if (!name) return (text) => text;
  const start = /^[\\/]/.test(home) ? SLASH : '';
  const whole = new RegExp(`${start}${parts.map(literal).join(SLASH)}(?![\\w-])`, 'gi');
  const either = [name, encodeURIComponent(name)].map(literal).join('|');
  const alone = new RegExp(`${WORD_START}(?:${either})(?![A-Za-z])`, 'gi');
  const anyUser = new RegExp(
    `${WORD_START}((?:users|home)${SLASH})(?!~)(?:[^\\\\/%"'\\s]|%(?!5c|2f)[0-9a-f]{2})+`,
    'gi',
  );
  return (text) => {
    let hidden = text.replace(whole, '~');
    // The full name first, before a part of it can be taken for another user's.
    // A one or two letter name would blank half of every sentence.
    if (name.length >= 3) hidden = hidden.replace(alone, '~');
    return hidden.replace(anyUser, '$1~');
  };
}

/**
 * A ready-made provider's public address is shown. For any other, only the server:
 * the rest may hold an account id or a token.
 */
export function safeAddress(baseUrl: string, presetId: string): string {
  try {
    const url = new URL(baseUrl);
    // Without "http://" the user name or password can end up anywhere.
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return '[not a web address]';
    }
    if (PRESETS.find((p) => p.id === presetId)?.baseUrl === baseUrl) return baseUrl;
    return `${url.origin}${url.pathname === '/' ? '' : '/…'}`;
  } catch {
    return '[not a web address]';
  }
}
