import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ReplyTooLongError, StreamError } from '../../../src/core/errors';
import { createAnthropicProvider } from '../../../src/core/providers/anthropic';
import { createGeminiProvider } from '../../../src/core/providers/gemini';
import { requestJson, streamSSE } from '../../../src/core/providers/http';
import { createOpenAICompatibleProvider } from '../../../src/core/providers/openai-compatible';
import type { LLMProvider } from '../../../src/core/providers/types';
import { startMockServer, type MockServer } from '../../contract/mockServer';

let server: MockServer;
beforeAll(async () => {
  server = await startMockServer();
});
afterAll(async () => {
  await server.close();
});

const config = (path = '') => ({
  id: 'p',
  baseUrl: `${server.url}${path}`,
  apiKey: 'test-key-0123456789',
  retry: { sleep: async () => {} },
});
const data = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
/** Each provider with the start of a good reply that says "Half". */
const providers: [string, () => LLMProvider, string][] = [
  [
    'openai',
    () => createOpenAICompatibleProvider(config('/v1')),
    data({ choices: [{ delta: { content: 'Half' } }] }),
  ],
  [
    'anthropic',
    () => createAnthropicProvider(config()),
    data({
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'text', text: '' },
    }) +
      data({
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: 'Half' },
      }),
  ],
  [
    'gemini',
    () => createGeminiProvider(config('/v1beta')),
    data({ candidates: [{ content: { role: 'model', parts: [{ text: 'Half' }] } }] }),
  ],
];

async function failure(events: AsyncIterable<unknown>): Promise<unknown> {
  try {
    for await (const event of events) void event;
  } catch (error) {
    return error;
  }
  return undefined;
}

const ask = (provider: LLMProvider) =>
  provider.stream(
    { model: 'm', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] },
    new AbortController().signal,
  );

describe.each(providers)('%s provider on a bad connection', (_name, make, half) => {
  it('reports invalid JSON as a cut-off or unreadable reply', async () => {
    server.reply({ chunks: ['data: {"oops\n\n'] });

    expect(await failure(ask(make()))).toBeInstanceOf(StreamError);
  });

  it('reports a connection dropped mid-reply the same way', async () => {
    server.reply({ chunks: [half], cut: true });
    const heard: string[] = [];
    const replying = async function* () {
      for await (const event of ask(make())) {
        if (event.type === 'text_delta') heard.push(event.text);
        yield event;
      }
    };

    expect(await failure(replying())).toBeInstanceOf(StreamError);
    expect(heard).toEqual(['Half']);
  });
});

describe('http', () => {
  const request = () => ({
    url: server.url,
    secrets: [],
    signal: new AbortController().signal,
  });

  it('reports a model list that is not JSON as unreadable', async () => {
    server.reply({ chunks: ['<html>Bad gateway</html>'] });

    await expect(requestJson(request())).rejects.toBeInstanceOf(StreamError);
  });

  it('cuts off a stream that grows past the limit', async () => {
    server.reply({ chunks: Array(20).fill(`data: ${'x'.repeat(100)}\n\n`) });

    const error = await failure(streamSSE({ ...request(), maxStreamBytes: 500 }));

    expect(error).toBeInstanceOf(ReplyTooLongError);
  });
});
