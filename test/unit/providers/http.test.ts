import { describe, expect, it } from 'vitest';
import {
  AuthError,
  ContextLengthError,
  NetworkError,
  ProviderError,
  StreamError,
} from '../../../src/core/errors';
import { streamSSE, type SSERequest } from '../../../src/core/providers/http';

const KEY = 'sk-test-SECRET123';

async function failure(overrides: Partial<SSERequest>): Promise<unknown> {
  const request: SSERequest = {
    url: 'http://example.invalid',
    secrets: [KEY],
    signal: new AbortController().signal,
    ...overrides,
  };
  try {
    for await (const event of streamSSE(request)) void event;
  } catch (error) {
    return error;
  }
  return undefined;
}

const respond = (status: number, body: string) => async () =>
  new Response(body, { status });

describe('http', () => {
  it.each([
    "This model's maximum context length is 8192 tokens",
    'prompt is too long: 9 > 8',
    '{"error":{"code":"context_length_exceeded"}}',
  ])('maps a too-long request to ContextLengthError: %s', async (body) => {
    expect(await failure({ fetch: respond(400, body) })).toBeInstanceOf(
      ContextLengthError,
    );
  });

  it('hides secrets in the stored error body, plain or URL-encoded', async () => {
    const key = 'a b+c/secret';
    const error = await failure({
      secrets: [key],
      fetch: respond(400, `${key} and ${encodeURIComponent(key)}`),
    });

    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).body).toBe('[redacted] and [redacted]');
  });

  it('hides secrets that a failing fetch puts in its message', async () => {
    const error = await failure({
      fetch: async () => {
        throw new TypeError(`Failed to parse URL from http://x?key=${KEY}`);
      },
    });

    expect(error).toBeInstanceOf(NetworkError);
    expect(String((error as NetworkError).cause)).not.toContain(KEY);
  });

  it('refuses redirects so keys are never sent to another host', async () => {
    let seen: RequestInit | undefined;
    await failure({
      fetch: async (_url, init) => {
        seen = init;
        return new Response('data: [DONE]\n\n');
      },
    });

    expect(seen?.redirect).toBe('error');
  });

  it('lets the adapter classify an error first', async () => {
    const error = await failure({
      fetch: respond(400, 'API_KEY_INVALID'),
      mapError: (status, body) =>
        status === 400 && body.includes('API_KEY') ? new AuthError() : undefined,
    });

    expect(error).toBeInstanceOf(AuthError);
  });

  it('keeps Retry-After on a server error', async () => {
    const error = await failure({
      fetch: async () =>
        new Response('', { status: 503, headers: { 'retry-after': '3' } }),
    });

    expect(error).toMatchObject({ name: 'ProviderError', retryAfterMs: 3000 });
  });

  it.each([
    ['free-models-per-day', undefined, false],
    ['tokens per day', '41000', false],
    // Back in a moment, so worth waiting for, whatever the words say.
    ['tokens per day', '7', true],
    ['requests per minute', undefined, true],
  ])('reads a 429 that says "%s" with Retry-After %s', async (body, after, retryable) => {
    const headers = after ? { 'retry-after': after } : undefined;
    const error = await failure({
      fetch: async () => new Response(body, { status: 429, ...(headers && { headers }) }),
    });

    expect(error).toMatchObject({ name: 'RateLimitError', retryable });
  });

  it('keeps the status error when the error body never arrives', async () => {
    const error = await failure({
      timeoutMs: 30,
      fetch: async (_url, init) => {
        const body = new ReadableStream({
          start: (c) =>
            init?.signal?.addEventListener('abort', () => c.error(new Error('abort'))),
        });
        return new Response(body, { status: 401 });
      },
    });

    expect(error).toBeInstanceOf(AuthError);
  });

  it('stops reading a huge error body', async () => {
    let pulls = 0;
    const body = new ReadableStream({
      pull: (c) => {
        pulls++;
        c.enqueue(new Uint8Array(10_000));
      },
    });

    const error = await failure({
      fetch: async () => new Response(body, { status: 400 }),
    });

    expect(error).toBeInstanceOf(ProviderError);
    expect(pulls).toBeLessThan(20);
  });

  it('keeps the underlying reason of a network failure', async () => {
    const error = await failure({
      fetch: async () => {
        throw new TypeError('fetch failed', { cause: new Error('ECONNREFUSED') });
      },
    });

    expect(String((error as NetworkError).cause)).toContain('ECONNREFUSED');
  });

  it('maps an empty success response to StreamError', async () => {
    const error = await failure({ fetch: async () => new Response(null) });

    expect(error).toBeInstanceOf(StreamError);
  });
});
