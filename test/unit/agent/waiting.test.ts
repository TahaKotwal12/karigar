import { describe, expect, it } from 'vitest';
import {
  NetworkError,
  RateLimitError,
  type KarigarError,
} from '../../../src/core/errors';
import { FakeProvider } from '../../../src/core/providers/fake';
import type { TryOptions } from '../../../src/core/providers/retry';
import type { ChatRequest } from '../../../src/core/providers/types';
import { done, say, world } from './loopSetup';

/** Reports pauses the way the real adapters do, then answers. */
class PausingProvider extends FakeProvider {
  constructor(private readonly pauses: { delayMs: number; error: KarigarError }[]) {
    super([done()]);
  }
  override stream(request: ChatRequest, signal: AbortSignal, how?: TryOptions) {
    this.pauses.forEach((pause, i) => how?.onRetry?.({ attempt: i + 1, ...pause }));
    return super.stream(request, signal);
  }
}

async function messages(...pauses: { delayMs: number; error: KarigarError }[]) {
  const w = world([], { options: { provider: new PausingProvider(pauses) } });
  await w.run('go');
  return w.of('provider_waiting').map((e) => e.message);
}

describe('waiting for the provider', () => {
  it('tells the person how long a rate limit pause is', async () => {
    const [message] = await messages({ delayMs: 40_000, error: new RateLimitError() });

    expect(message).toContain('limit was reached');
    expect(message).toContain('Waiting 40 seconds');
  });

  it('does not call a broken connection a limit', async () => {
    const [message] = await messages({ delayMs: 4000, error: new NetworkError() });

    expect(message).toContain('Trying again in 4 seconds');
    expect(message).not.toContain('limit');
  });

  it('says nothing about a short pause', async () => {
    expect(await messages({ delayMs: 1000, error: new RateLimitError() })).toEqual([]);
  });

  it('says so too when a reply broke off halfway', async () => {
    const error = new RateLimitError({ retryAfterMs: 25_000 });
    const w = world([[say('Half'), { type: 'error', error }]]);
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 30);
    await w.run('go', stop.signal);

    expect(w.of('provider_waiting')).toMatchObject([
      { message: expect.stringContaining('Waiting 25 seconds') },
    ]);
  });

  it("suggests another model when the day's limit is used up", async () => {
    const error = new RateLimitError({ daily: true });
    const w = world([[{ type: 'error', error }]]);

    expect(await w.run('go')).toMatchObject({ status: 'failed' });
    expect(w.of('error')).toMatchObject([
      { retryable: false, fix: expect.stringContaining('another model') },
    ]);
  });
});
