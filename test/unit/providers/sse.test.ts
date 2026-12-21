import { describe, expect, it, vi } from 'vitest';
import { StreamError } from '../../../src/core/errors';
import { parseSSE, type SSEEvent } from '../../../src/core/providers/sse';

function streamOf(chunks: Uint8Array[]) {
  let next = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[next++];
      if (chunk) controller.enqueue(chunk);
      else controller.close();
    },
  });
}

const encode = (text: string) => new TextEncoder().encode(text);

async function parse(chunks: Uint8Array[]): Promise<SSEEvent[]> {
  const events: SSEEvent[] = [];
  for await (const event of parseSSE(streamOf(chunks))) events.push(event);
  return events;
}

const parseText = (text: string) => parse([encode(text)]);

/** Small seeded generator so a failing split can be reproduced. */
function randomSplit(bytes: Uint8Array, seed: number): Uint8Array[] {
  let state = seed;
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < bytes.length;) {
    state = (state * 48271) % 2147483647;
    const size = 1 + (state % 9);
    chunks.push(bytes.slice(i, (i += size)));
  }
  return chunks;
}

describe('sse', () => {
  it.each([
    ['LF', '\n'],
    ['CRLF', '\r\n'],
    ['CR', '\r'],
  ])('reads events when lines end with %s', async (_, end) => {
    const text = ['data: one', '', 'data: two', '', ''].join(end);

    expect(await parseText(text)).toEqual([{ data: 'one' }, { data: 'two' }]);
  });

  it('joins multi-line data and keeps the event name', async () => {
    const events = await parseText('event: delta\ndata: a\ndata:b\ndata:  c\n\n');

    expect(events).toEqual([{ event: 'delta', data: 'a\nb\n c' }]);
  });

  it('ignores comments, unknown fields and events without data', async () => {
    const events = await parseText(': ping\nretry: 5\nevent: x\n\nfoo\ndata: y\n\n');

    expect(events).toEqual([{ data: 'y' }]);
  });

  it('strips a byte order mark at the start', async () => {
    expect(await parseText('﻿data: a\n\n')).toEqual([{ data: 'a' }]);
  });

  it('stops after [DONE] when more data follows', async () => {
    const events = await parseText('data: a\n\ndata: [DONE]\n\ndata: late\n\n');

    expect(events).toEqual([{ data: 'a' }, { data: '[DONE]' }]);
  });

  it('delivers the last event when the final blank line is missing', async () => {
    expect(await parseText('data: tail')).toEqual([{ data: 'tail' }]);
  });

  it('gives identical output for random chunk splits', async () => {
    const bytes = encode(
      'event: e\r\ndata: héllo 🌍\r\ndata: {"a":1}\r\n\r\n: c\ndata: x\n\ndata: [DONE]\n\n',
    );
    const expected = await parse([bytes]);
    expect(expected).toHaveLength(3);

    for (let seed = 1; seed <= 300; seed++) {
      expect(await parse(randomSplit(bytes, seed)), `seed ${seed}`).toEqual(expected);
    }
    expect(await parse(Array.from(bytes, (b) => Uint8Array.of(b)))).toEqual(expected);
  });

  it('cancels the source when the reader stops early', async () => {
    const onCancel = vi.fn();
    // Stays open like a live connection: cancelling a finished stream does nothing.
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(encode('data: a\n\ndata: b\n\n')),
      cancel: onCancel,
    });

    for await (const event of parseSSE(stream)) {
      expect(event.data).toBe('a');
      break;
    }

    expect(onCancel).toHaveBeenCalled();
  });

  it.each([
    ['one endless line', ['data: ' + 'x'.repeat(50)]],
    ['many data lines', Array.from({ length: 10 }, () => 'data: xxxxxxxx\n')],
  ])('throws StreamError when an event is too large: %s', async (_, parts) => {
    const run = async () => {
      for await (const event of parseSSE(streamOf(parts.map(encode)), 40)) void event;
    };

    await expect(run()).rejects.toBeInstanceOf(StreamError);
  });
});
