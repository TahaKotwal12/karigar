import { AbortedError, KarigarError, ProviderError, RateLimitError } from '../errors';
import type { StreamEvent } from '../types';

export interface RetryOptions {
  /** Total tries, including the first. Left out: 4, or 8 while a rate limit is waited out. */
  maxTries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** A longer Retry-After is reported to the user instead of silently waiting. */
  maxRetryAfterMs?: number;
  /** Retry even after output arrived. The caller must then discard that output. */
  retryAfterOutput?: boolean;
  signal?: AbortSignal;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  random?: () => number;
  onRetry?: (info: { attempt: number; delayMs: number; error: KarigarError }) => void;
}

const MAX_TRIES = 4;
const MAX_RATE_LIMIT_TRIES = 8;
/** All waits of one request together. A free tier's "per minute" limit fits in it. */
const MAX_RATE_LIMIT_WAIT_MS = 180_000;

/** What the caller of one request may choose; the rest is set per provider. */
export type TryOptions = Pick<RetryOptions, 'maxTries' | 'onRetry'>;

/** A timer that rejects with AbortedError when the signal aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new AbortedError());
    const onAbort = () => {
      clearTimeout(timer);
      reject(new AbortedError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** True when a provider's words say that the allowance of a whole day is gone. */
export const isDailyLimit = (details: string) => /per[-_ ]?day/i.test(details);

/** Reads a Retry-After header (seconds or an HTTP date) as milliseconds. */
export function parseRetryAfter(
  header: string | null,
  now = Date.now(),
): number | undefined {
  const value = header?.trim();
  if (!value) return undefined;
  if (/^\d+(\.\d+)?$/.test(value)) return Number(value) * 1000;
  if (!/[a-z]{3}/i.test(value)) return undefined;
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

/** Exponential backoff; jitter picks between half and all of the step. */
function delayFor(error: KarigarError, attempt: number, options: RetryOptions): number {
  const { baseDelayMs = 1000, maxDelayMs = 30_000, random = Math.random } = options;
  const step = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
  const backoff = Math.round(step * (0.5 + random() / 2));
  const asked =
    error instanceof RateLimitError || error instanceof ProviderError
      ? error.retryAfterMs
      : undefined;
  // "Try again in 0 seconds" is common and wrong: never wait less than the usual step.
  return Math.max(asked ?? 0, backoff);
}

const OUTPUT_EVENTS = new Set<StreamEvent['type']>([
  'text_delta',
  'reasoning_delta',
  'reasoning_done',
  'tool_call',
]);

/**
 * Runs a stream, starting it again after retryable errors. Usage is held back until
 * the try is final, so a retried try is never counted twice.
 */
export async function* retryStream(
  start: () => AsyncIterable<StreamEvent>,
  options: RetryOptions = {},
): AsyncGenerator<StreamEvent> {
  const { signal } = options;
  const wait = options.sleep ?? sleep;
  let waitedMs = 0;

  for (let attempt = 1; ; attempt++) {
    if (signal?.aborted) throw new AbortedError();
    let sawOutput = false;
    let usage: StreamEvent | undefined;
    try {
      for await (const event of start()) {
        if (event.type === 'usage') {
          usage = event;
          continue;
        }
        if (event.type === 'done' && usage) {
          yield usage;
          usage = undefined;
        }
        sawOutput ||= OUTPUT_EVENTS.has(event.type);
        yield event;
      }
      if (usage) yield usage;
      return;
    } catch (error) {
      const delayMs = retryDelay(error, attempt, sawOutput, waitedMs, options);
      if (delayMs === undefined) {
        if (usage) yield usage;
        throw error;
      }
      waitedMs += delayMs;
      await wait(delayMs, signal);
    }
  }
}

/** How long to wait before the next try, or undefined to give up. */
function retryDelay(
  error: unknown,
  attempt: number,
  sawOutput: boolean,
  waitedMs: number,
  options: RetryOptions,
): number | undefined {
  const { maxRetryAfterMs = 120_000 } = options;
  if (!(error instanceof KarigarError) || !error.retryable) return undefined;
  // The provider said when to come back, so it is worth more tries than a failure.
  const limited = error instanceof RateLimitError && error.retryAfterMs !== undefined;
  const maxTries = options.maxTries ?? (limited ? MAX_RATE_LIMIT_TRIES : MAX_TRIES);
  if (attempt >= maxTries) return undefined;
  if (sawOutput && !options.retryAfterOutput) return undefined;
  const delayMs = delayFor(error, attempt, options);
  if (delayMs > maxRetryAfterMs) return undefined;
  if (limited && waitedMs + delayMs > MAX_RATE_LIMIT_WAIT_MS) return undefined;
  options.onRetry?.({ attempt, delayMs, error });
  return delayMs;
}
