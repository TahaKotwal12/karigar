import {
  AbortedError,
  KarigarError,
  AuthError,
  ConfigError,
  ContextLengthError,
  NetworkError,
  ProviderError,
  RateLimitError,
  ReplyTooLongError,
  StreamError,
  TimeoutError,
  type Redact,
} from '../errors';
import type { Logger } from '../logger';
import { isDailyLimit, parseRetryAfter } from './retry';
import { parseSSE, type SSEEvent } from './sse';

export interface SSERequest {
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  /** Strings to hide in anything kept from a failure (API keys, secret headers). */
  secrets: string[];
  signal: AbortSignal;
  timeoutMs?: number;
  /** The most one streamed reply may weigh. */
  maxStreamBytes?: number;
  logger?: Logger;
  fetch?: typeof fetch;
  /**
   * Lets an adapter recognise its own error shapes before the shared rules.
   * The body is raw: use it to classify, never keep or log it.
   */
  mapError?: (status: number, body: string) => KarigarError | undefined;
}

const MAX_ERROR_BODY = 2000;
const MAX_ERROR_BYTES = 65_536;
/** Tool-call text is gathered before anyone else sees it, so it is capped here. */
const MAX_STREAM_BYTES = 128 * 1024 * 1024;
const TOO_LONG =
  /context[ _-]?(length|window)|prompt is too long|exceeds? context limit|too many (input )?tokens/i;

/** Hides the secrets as written, URL-encoded or JSON-escaped. */
export function redactor(secrets: string[]): Redact {
  const forms = secrets
    .filter(Boolean)
    .flatMap((s) => [s, encodeURIComponent(s), JSON.stringify(s).slice(1, -1)]);
  return (text) =>
    forms.reduce((result, secret) => result.replaceAll(secret, '[redacted]'), text);
}

/** Aborts a controller when the caller aborts or the provider stays silent too long. */
function watch(signal: AbortSignal, timeoutMs: number) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });

  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    /** Times only the waiting, not what the caller does between pieces. */
    async wait<T>(work: Promise<T>): Promise<T> {
      timer = setTimeout(() => {
        timedOut = true;
        abort();
      }, timeoutMs);
      try {
        return await work;
      } finally {
        clearTimeout(timer);
      }
    },
    close() {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      abort();
    },
  };
}

type Watch = ReturnType<typeof watch>;

function timed(
  body: ReadableStream<Uint8Array>,
  watched: Watch,
  maxBytes: number,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let received = 0;
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const { done, value } = await watched.wait(reader.read());
        if (done) return controller.close();
        received += value.length;
        if (received > maxBytes) throw new ReplyTooLongError();
        controller.enqueue(value);
      },
      cancel: () => reader.cancel(),
    },
    // Read from the network only when the caller asks.
    { highWaterMark: 0 },
  );
}

/** Reads the start of an error body; a missing one must not hide the status. */
async function errorBody(response: Response, watched: Watch): Promise<string> {
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let text = '';
  try {
    while (reader && text.length < MAX_ERROR_BYTES) {
      const { done, value } = await watched.wait(reader.read());
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    // Keep what arrived.
  }
  return text;
}

async function httpError(
  response: Response,
  redact: Redact,
  watched: Watch,
  mapError: SSERequest['mapError'],
): Promise<KarigarError> {
  const { status } = response;
  const body = await errorBody(response, watched);
  const retryAfterMs = parseRetryAfter(response.headers.get('retry-after'));
  const mapped = mapError?.(status, body);
  if (mapped) return mapped;
  if (status === 401 || status === 403) return new AuthError();
  if (status === 429) {
    const soon = retryAfterMs !== undefined && retryAfterMs <= 120_000;
    return new RateLimitError({ retryAfterMs, daily: !soon && isDailyLimit(body) });
  }
  if ((status === 400 || status === 413) && TOO_LONG.test(body)) {
    return new ContextLengthError();
  }
  // Redact before cutting, so a secret cannot survive as a half.
  const kept = redact(body).slice(0, MAX_ERROR_BODY);
  return new ProviderError(status, kept, redact, { retryAfterMs });
}

/** Turns whatever was thrown into a KarigarError without leaking the request. */
function toFailure(
  error: unknown,
  redact: Redact,
  timedOut: boolean,
  responded: boolean,
): KarigarError {
  // Already classified, for example a status error whose body timed out.
  if (error instanceof KarigarError) return error;
  if (timedOut) return new TimeoutError();
  // The original error may quote the URL or headers, so keep only redacted text.
  const reason = error instanceof Error && error.cause ? `: ${String(error.cause)}` : '';
  const cause = new Error(redact(`${String(error)}${reason}`));
  if (reason.includes('redirect')) return new ConfigError({ cause });
  return responded ? new StreamError({ cause }) : new NetworkError({ cause });
}

/**
 * Sends one request and hands the successful response to `read`.
 * Every failure is thrown as a KarigarError.
 */
async function* send<T>(
  request: SSERequest,
  read: (response: Response, watched: Watch) => AsyncIterable<T>,
): AsyncGenerator<T> {
  const { signal, timeoutMs = 120_000, logger } = request;
  if (signal.aborted) throw new AbortedError();
  const redact = redactor(request.secrets);
  const watched = watch(signal, timeoutMs);
  let response: Response | undefined;

  try {
    response = await watched.wait(
      (request.fetch ?? fetch)(request.url, {
        method: request.method ?? 'POST',
        headers: request.headers,
        body: request.body,
        signal: watched.signal,
        // A redirect could carry the key to another host.
        redirect: 'error',
      }),
    );
    if (!response.ok) {
      throw await httpError(response, redact, watched, request.mapError);
    }
    for await (const item of read(response, watched)) {
      if (signal.aborted) throw new AbortedError();
      yield item;
    }
    if (signal.aborted) throw new AbortedError();
  } catch (error) {
    if (signal.aborted) throw new AbortedError();
    const failure = toFailure(error, redact, watched.timedOut(), !!response);
    logger?.warn('provider request failed', {
      error: failure.name,
      status: response?.status,
    });
    throw failure;
  } finally {
    watched.close();
  }
}

/** Sends one request and yields its Server-Sent Events. */
export function streamSSE(request: SSERequest): AsyncGenerator<SSEEvent> {
  return send(request, async function* (response, watched) {
    if (!response.body) throw new StreamError();
    const maxBytes = request.maxStreamBytes ?? MAX_STREAM_BYTES;
    yield* parseSSE(timed(response.body, watched, maxBytes));
  });
}

/** Sends a GET and returns the parsed JSON body. */
export async function requestJson(request: SSERequest): Promise<unknown> {
  const replies = send({ method: 'GET', ...request }, async function* (res, watched) {
    const body: unknown = await watched.wait(res.json());
    yield body;
  });
  let result: unknown;
  for await (const body of replies) result = body;
  return result;
}
