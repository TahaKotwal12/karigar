import { randomBytes } from 'node:crypto';

// Crockford base32: digits and letters without I, L, O, U; sorts correctly as text.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const TIME_LENGTH = 10;
const RANDOM_LENGTH = 16;

export interface IdOptions {
  now?: () => number;
  random?: (length: number) => Uint8Array;
}

function encodeTime(time: number): string {
  let rest = time;
  let text = '';
  for (let i = 0; i < TIME_LENGTH; i++) {
    text = ALPHABET.charAt(rest % 32) + text;
    rest = Math.floor(rest / 32);
  }
  return text;
}

/** Adds one to the base32 digits; false means every digit overflowed. */
function increment(digits: number[]): boolean {
  for (let i = digits.length - 1; i >= 0; i--) {
    const next = (digits[i] ?? 0) + 1;
    digits[i] = next % 32;
    if (next < 32) return true;
  }
  return false;
}

/** Ids that are unique and sort in creation order, even within one millisecond. */
export function createIdGenerator(options: IdOptions = {}): () => string {
  const { now = Date.now, random = randomBytes } = options;
  let lastTime = -1;
  let digits: number[] = [];

  return () => {
    const time = now();
    if (time > lastTime) {
      lastTime = time;
      digits = Array.from(random(RANDOM_LENGTH), (byte) => byte % 32);
    } else if (!increment(digits)) {
      lastTime += 1;
    }
    return encodeTime(lastTime) + digits.map((d) => ALPHABET.charAt(d)).join('');
  };
}

export const newId = createIdGenerator();
