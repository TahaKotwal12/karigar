/** Notices a model that is going round in circles or has stopped using tools. */
import type { ToolCall } from '../types';

export const REPEAT_LIMIT = 3;
export const MAX_NUDGES = 2;

export const NUDGE =
  '[Karigar] You did not use a tool. If the task is done, call attempt_completion. If you need something from the user, call ask_followup_question. Otherwise use a tool.';

export const TOO_LONG =
  '[Karigar] Your reply was too long and was cut off before you used a tool. Do it in smaller pieces.';

/**
 * Words that promise a next step. "Let me know" is only a polite ending, and "now"
 * counts only at the start: "tests are now passing" is a result, not a promise.
 */
const PROMISE =
  /\b(let me(?! know)|i['’]ll(?! be| not| never)|i will(?! be| not| never)|i am going to|i['’]m going to)\b|^\W*now \w+ing\b/i;
/** A question or a condition waits for the person, so it is not pushed. */
const WAITS = /\?\W*$|\bif you\b|\bsay yes\b/i;

/** True when the last line says what will be done, instead of being an answer. */
export function promisesAction(text: string): boolean {
  const last = text.trim().split('\n').at(-1) ?? '';
  return PROMISE.test(last) && !WAITS.test(last);
}

/** The same value gives the same text, whatever order its keys arrived in. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value !== 'object' || value === null) return JSON.stringify(value) ?? '';
  const entries = Object.entries(value)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`);
  return `{${entries.join(',')}}`;
}

/** One per run: it counts identical steps that follow each other. */
export class RepeatDetector {
  private last?: string;
  private count = 0;

  private seen(key: string): boolean {
    this.count = key === this.last ? this.count + 1 : 1;
    this.last = key;
    return this.count >= REPEAT_LIMIT;
  }

  /** Something else happened, so the next step is not "in a row". */
  reset(): void {
    this.last = undefined;
  }

  call({ name, input }: ToolCall): boolean {
    return this.seen(`${name} ${canonical(input)}`);
  }

  /** A call too broken to read. Any three in a row are enough. */
  brokenCall(): boolean {
    return this.seen('broken');
  }
}
