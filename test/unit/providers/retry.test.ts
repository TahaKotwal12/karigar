import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AbortedError,
  AuthError,
  NetworkError,
  ProviderError,
  RateLimitError,
} from '../../../src/core/errors';
import {
  parseRetryAfter,
  retryStream,
  type RetryOptions,
} from '../../../src/core/providers/retry';
import type { StreamEvent } from '../../../src/core/types';

const text: StreamEvent = { type: 'text_delta', text: 'hi' };

/** Each attempt plays the next list; an Error item is thrown. */
function attempts(...plans: (StreamEvent | Error)[][]) {
  const calls = { count: 0 };
  const factory = async function* () {
    for (const item of plans[calls.count++] ?? []) {
      if (item instanceof Error) throw item;
      yield item;
    }
  };
  return { calls, factory };
}

async function collect(factory: () => AsyncIterable<StreamEvent>, o?: RetryOptions) {
  const events: StreamEvent[] = [];
  let error: unknown;
  const run = (async () => {
    try {
      for await (const event of retryStream(factory, o)) events.push(event);
    } catch (caught) {
      error = caught;
    }
  })();
  await vi.runAllTimersAsync();
  await run;
  return { events, error };
}

const delays: number[] = [];
const options: RetryOptions = {
  random: () => 1,
  onRetry: ({ delayMs }) => delays.push(delayMs),
};

describe('retry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    delays.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('succeeds when a later try works', async () => {
    const { factory, calls } = attempts([new NetworkError()], [text]);

    const result = await collect(factory, options);

    expect(result).toEqual({ events: [text], error: undefined });
    expect(calls.count).toBe(2);
  });

  it('doubles the delay and stops after four tries', async () => {
    const fail = [new NetworkError()];
    const { factory, calls } = attempts(fail, fail, fail, fail, [text]);

    const result = await collect(factory, options);

    expect(result.error).toBeInstanceOf(NetworkError);
    expect(calls.count).toBe(4);
    expect(delays).toEqual([1000, 2000, 4000]);
  });

  it('waits less than the full delay when jitter is low', async () => {
    const { factory } = attempts([new NetworkError()], [text]);

    await collect(factory, { ...options, random: () => 0 });

    expect(delays).toEqual([500]);
  });

  it('does not wake before the delay has passed', async () => {
    const { factory, calls } = attempts([new NetworkError()], [text]);
    const first = retryStream(factory, options)[Symbol.asyncIterator]().next();

    await vi.advanceTimersByTimeAsync(999);
    expect(calls.count).toBe(1);
    await vi.advanceTimersByTimeAsync(1);

    expect(await first).toMatchObject({ value: text });
  });

  it('honours Retry-After', async () => {
    const { factory } = attempts([new RateLimitError({ retryAfterMs: 9000 })], [text]);

    await collect(factory, options);

    expect(delays).toEqual([9000]);
  });

  it('waits longer each time when the provider keeps saying "0 seconds"', async () => {
    const now = [new RateLimitError({ retryAfterMs: 0 })];
    const { factory, calls } = attempts(now, now, now, now, now, [text]);

    const result = await collect(factory, options);

    expect(result).toEqual({ events: [text], error: undefined });
    expect(calls.count).toBe(6);
    expect(delays).toEqual([1000, 2000, 4000, 8000, 16_000]);
  });

  it('stops waiting for a rate limit after three minutes in all', async () => {
    const minute = [new RateLimitError({ retryAfterMs: 59_000 })];
    const { factory, calls } = attempts(minute, minute, minute, minute, [text]);

    expect((await collect(factory, options)).error).toBeInstanceOf(RateLimitError);
    expect(calls.count).toBe(4);
  });

  it('keeps to the number of tries it was given', async () => {
    const now = [new RateLimitError({ retryAfterMs: 0 })];
    const { factory, calls } = attempts(now, [text]);

    await collect(factory, { ...options, maxTries: 1 });

    expect(calls.count).toBe(1);
  });

  it("does not try again when the day's limit is used up", async () => {
    const limit = new RateLimitError({ retryAfterMs: 5000, daily: true });
    const { factory, calls } = attempts([limit], [text]);

    expect((await collect(factory, options)).error).toBe(limit);
    expect(calls.count).toBe(1);
  });

  it('gives up when Retry-After is very long', async () => {
    const limit = new RateLimitError({ retryAfterMs: 3_600_000 });
    const { factory, calls } = attempts([limit], [text]);

    expect((await collect(factory, options)).error).toBe(limit);
    expect(calls.count).toBe(1);
  });

  it.each([new AuthError(), new Error('bug')])('does not retry %s', async (failure) => {
    const { factory, calls } = attempts([failure], [text]);

    expect((await collect(factory, options)).error).toBe(failure);
    expect(calls.count).toBe(1);
  });

  it('does not retry after output has streamed', async () => {
    const { factory, calls } = attempts([text, new NetworkError()], [text]);

    const result = await collect(factory, options);

    expect(result.events).toEqual([text]);
    expect(result.error).toBeInstanceOf(NetworkError);
    expect(calls.count).toBe(1);
  });

  it('retries after output when the caller opts in', async () => {
    const { factory } = attempts([text, new NetworkError()], [text]);

    const result = await collect(factory, { ...options, retryAfterOutput: true });

    expect(result.events).toEqual([text, text]);
  });

  it('honours Retry-After on a server error', async () => {
    const busy = new ProviderError(503, '', (t) => t, { retryAfterMs: 8000 });
    const { factory } = attempts([busy], [text]);

    await collect(factory, options);

    expect(delays).toEqual([8000]);
  });

  it('reports usage once when a try that sent usage is retried', async () => {
    const usage: StreamEvent = { type: 'usage', in: 1, out: 1 };
    const done: StreamEvent = { type: 'done', stopReason: 'end' };
    const { factory } = attempts([usage, new NetworkError()], [usage, text, done]);

    const result = await collect(factory, options);

    expect(result.events).toEqual([text, usage, done]);
  });

  it('still reports usage when the failure is final', async () => {
    const usage: StreamEvent = { type: 'usage', in: 1, out: 1 };
    const { factory } = attempts([usage, text, new NetworkError()]);

    const result = await collect(factory, options);

    expect(result.events).toEqual([text, usage]);
  });

  it('treats a finished reasoning block as output', async () => {
    const block: StreamEvent = { type: 'reasoning_done', text: 'r' };
    const { factory, calls } = attempts([block, new NetworkError()], [text]);

    await collect(factory, options);

    expect(calls.count).toBe(1);
  });

  it('stops waiting when aborted', async () => {
    const controller = new AbortController();
    const { factory, calls } = attempts([new NetworkError()], [text]);

    const result = await collect(factory, {
      signal: controller.signal,
      onRetry: () => setTimeout(() => controller.abort(), 10),
    });

    expect(result.error).toBeInstanceOf(AbortedError);
    expect(calls.count).toBe(1);
  });

  it.each([
    ['7', 7000],
    ['0', 0],
    ['Thu, 01 Jan 1970 00:00:30 GMT', 20_000],
    ['Thu, 01 Jan 1970 00:00:01 GMT', 0],
    ['soon', undefined],
    ['-3', undefined],
    ['', undefined],
    [null, undefined],
  ])('parses Retry-After %s', (header, expected) => {
    expect(parseRetryAfter(header, 10_000)).toBe(expected);
  });
});
