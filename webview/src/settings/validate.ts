/** Checks on the settings form, so mistakes are caught before anything is sent. */

/** Returns a plain-words problem, or undefined when the address is fine. */
export function checkAddress(value: string): string | undefined {
  const text = value.trim();
  if (!text) return 'Type the server address.';
  if (text.includes('YOUR-')) return 'Replace the YOUR-... part with your own name.';
  try {
    const url = new URL(text);
    if (!/^https?:$/.test(url.protocol))
      return 'The address must start with http:// or https://.';
    if (url.username || url.password || url.search || url.hash) {
      return 'No password, "?" or "#" in the address: keys go in the key box.';
    }
    return undefined;
  } catch {
    return 'That does not look like an address. Type one like https://api.example.com/v1.';
  }
}

export function checkKey(value: string): string | undefined {
  const text = value.trim();
  if (!text) return undefined;
  if (/\s/.test(text) || /\p{Cc}/u.test(text)) {
    return 'A key has no spaces or line breaks. Paste it again.';
  }
  if (text.length > 4096) return 'That key is too long. Paste only the key.';
  return undefined;
}

export function checkModel(value: string): string | undefined {
  const text = value.trim();
  if (!text) return 'Type the model name.';
  if (text.length > 200 || /\p{Cc}/u.test(text))
    return 'That model name is not valid. Copy it from your provider.';
  return undefined;
}

/** Empty is allowed (use what the provider says). */
export function checkContext(value: string): string | undefined {
  const text = value.trim();
  if (!text) return undefined;
  const number = Number(text);
  if (!/^\d+$/.test(text) || number < 1000 || number > 10_000_000) {
    return 'A whole number of tokens, from 1000 up. Leave empty to use the default.';
  }
  return undefined;
}

const whole = (text: string) => /^\d+$/.test(text.trim());

/** Seconds a command may run. */
export function checkTimeout(value: string): string | undefined {
  const n = Number(value.trim());
  return whole(value) && n >= 1 && n <= 3600
    ? undefined
    : 'A whole number of seconds, from 1 to 3600.';
}

/** One pattern per line. */
export function checkGlobs(value: string): string | undefined {
  const lines = value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length > 100) return 'Use at most 100 patterns.';
  if (lines.some((line) => /\p{Cc}/u.test(line)))
    return 'Patterns cannot hold control characters. Type them again.';
  if (lines.some((line) => line.length > 200))
    return 'Each pattern is at most 200 characters.';
  return undefined;
}

export const globsFrom = (value: string): string[] =>
  value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

/** A limit where empty or 0 means no limit. */
export function checkLimit(value: string, max: number): string | undefined {
  const text = value.trim();
  if (!text) return undefined;
  return whole(text) && Number(text) <= max
    ? undefined
    : `A whole number up to ${max.toLocaleString('en-US')}. Use 0 for no limit.`;
}

export function checkDollars(value: string): string | undefined {
  const text = value.trim();
  if (!text) return undefined;
  const n = Number(text);
  return /^\d+(\.\d+)?$/.test(text) && n <= 1_000_000
    ? undefined
    : 'A number of dollars, like 2.50. Use 0 for no limit.';
}

export function checkRange(value: string, min: number, max: number): string | undefined {
  const n = Number(value.trim());
  return whole(value) && n >= min && n <= max
    ? undefined
    : `A whole number from ${min} to ${max}.`;
}
