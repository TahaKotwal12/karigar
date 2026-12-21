import { StreamError } from '../errors';

export interface SSEEvent {
  event?: string;
  data: string;
}

const MAX_EVENT_CHARS = 10_000_000;

/** Turns text pieces into lines ending in LF, CRLF or CR, however they are cut. */
async function* lines(
  stream: ReadableStream<Uint8Array>,
  maxChars: number,
): AsyncGenerator<string> {
  const reader = stream.getReader();
  // TextDecoder keeps split characters together and drops a leading byte order mark.
  const decoder = new TextDecoder();
  let buffer = '';
  let skipLineFeed = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      let text = done ? decoder.decode() : decoder.decode(value, { stream: true });
      // The LF of a CRLF pair may arrive in the next piece.
      if (skipLineFeed && text.startsWith('\n')) text = text.slice(1);
      if (text) skipLineFeed = text.endsWith('\r');
      const parts = (buffer + text).split(/\r\n|\r|\n/);
      buffer = parts.pop() ?? '';
      yield* parts;
      if (buffer.length > maxChars) throw new StreamError();
      if (done) break;
    }
    if (buffer) yield buffer;
  } finally {
    // Closes the connection when the caller stops early; harmless after the end.
    reader.cancel().catch(() => {});
  }
}

/**
 * Parses Server-Sent Events. Stops after a `[DONE]` event, which is delivered so the
 * caller can tell a finished reply from a cut one. Unlike the browser standard, an
 * unterminated last event is delivered: callers validate the JSON anyway.
 */
export async function* parseSSE(
  stream: ReadableStream<Uint8Array>,
  maxChars = MAX_EVENT_CHARS,
): AsyncGenerator<SSEEvent> {
  let name = '';
  let data: string[] = [];
  let size = 0;

  const take = (): SSEEvent | undefined => {
    const event = data.length
      ? { ...(name && { event: name }), data: data.join('\n') }
      : undefined;
    name = '';
    data = [];
    size = 0;
    return event;
  };

  for await (const line of lines(stream, maxChars)) {
    if (line === '') {
      const event = take();
      if (event) yield event;
      if (event?.data === '[DONE]') return;
      continue;
    }
    if (line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') name = value;
    if (field === 'data') {
      data.push(value);
      size += value.length + 1;
      if (size > maxChars) throw new StreamError();
    }
  }
  const last = take();
  if (last) yield last;
}
