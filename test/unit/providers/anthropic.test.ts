import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AuthError,
  ConfigError,
  ContextLengthError,
  ProviderError,
  RateLimitError,
  StreamError,
} from '../../../src/core/errors';
import {
  createAnthropicProvider,
  type AnthropicConfig,
} from '../../../src/core/providers/anthropic';
import type { ChatRequest } from '../../../src/core/providers/types';
import type { Block, StreamEvent } from '../../../src/core/types';
import { startMockServer, type MockServer } from '../../contract/mockServer';
import { anthropicFixture } from '../../fixtures/providers/anthropic';

let server: MockServer;
beforeAll(async () => {
  server = await startMockServer();
});
afterAll(async () => {
  await server.close();
});

const hello: ChatRequest = {
  model: 'claude-test',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
};

const make = (config: Partial<AnthropicConfig> = {}) =>
  createAnthropicProvider({
    id: 'anthropic',
    baseUrl: server.url,
    apiKey: 'sk-ant-test-0123456789',
    retry: { sleep: async () => {} },
    ...config,
  });

async function run(
  fixtures: string[],
  request: ChatRequest = hello,
  config: Partial<AnthropicConfig> = {},
) {
  server.reply(...fixtures.map((name) => ({ chunks: [anthropicFixture(name)] })));
  const events: StreamEvent[] = [];
  let error: unknown;
  try {
    const signal = new AbortController().signal;
    for await (const e of make(config).stream(request, signal)) events.push(e);
  } catch (caught) {
    error = caught;
  }
  return { events, error };
}

const sent = () => JSON.parse(server.requests[0]?.body ?? '{}') as unknown;

const sse = (type: string, data: object) =>
  `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;

describe('anthropic request', () => {
  it('sends the documented path, headers and a minimal body', async () => {
    await run(['text']);

    expect(server.requests[0]?.url).toBe('/v1/messages');
    expect(server.requests[0]?.headers).toMatchObject({
      authorization: 'Bearer sk-ant-test-0123456789',
      'anthropic-version': '2026-10-21',
      'content-type': 'application/json',
    });
    expect(sent()).toEqual({
      model: 'claude-test',
      max_tokens: 4096,
      stream: true,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
    });
  });

  it('uses x-api-key when asked and does not double /v1', async () => {
    await run(['text'], hello, {
      authStyle: 'x-api-key',
      baseUrl: `${server.url}/v1/`,
    });

    expect(server.requests[0]?.url).toBe('/v1/messages');
    expect(server.requests[0]?.headers['x-api-key']).toBe('sk-ant-test-0123456789');
    expect(server.requests[0]?.headers.authorization).toBeUndefined();
  });

  it('sends system, tools and max tokens but never temperature', async () => {
    await run(['text'], {
      ...hello,
      system: 'Be brief.',
      temperature: 0.2,
      maxOutput: 100,
      tools: [
        { name: 'read_file', description: 'Reads', inputSchema: { type: 'object' } },
      ],
    });

    expect(sent()).toMatchObject({
      system: 'Be brief.',
      max_tokens: 100,
      tools: [
        { name: 'read_file', description: 'Reads', input_schema: { type: 'object' } },
      ],
    });
    expect(sent()).not.toHaveProperty('temperature');
    expect(sent()).not.toHaveProperty('cache_control');
    expect(sent()).not.toHaveProperty('thinking');
  });

  it('adds cache and thinking hints only when switched on', async () => {
    await run(['text'], hello, { promptCaching: true, showThinking: true });

    expect(sent()).toMatchObject({
      cache_control: { type: 'ephemeral' },
      thinking: { type: 'adaptive', display: 'summarized' },
    });
  });

  it('maps tool turns and puts tool results first in the user message', async () => {
    const thinking = { type: 'thinking', thinking: '', signature: 'sig' };
    await run(['text'], {
      model: 'claude-test',
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'go' }] },
        {
          role: 'assistant',
          content: [
            { type: 'reasoning', text: '', providerData: thinking },
            { type: 'reasoning', text: 'from another provider' },
            { type: 'text', text: '' },
            { type: 'tool_use', id: 'toolu_1', name: 'read_file', input: { path: 'a' } },
          ],
        },
        { role: 'user', content: [{ type: 'text', text: 'and hurry' }] },
        {
          role: 'user',
          content: [
            { type: 'tool_result', toolUseId: 'toolu_1', content: 'no', isError: true },
          ],
        },
      ],
    });

    expect(sent()).toMatchObject({
      messages: [
        { role: 'user' },
        {
          role: 'assistant',
          content: [
            thinking,
            { type: 'tool_use', id: 'toolu_1', name: 'read_file', input: { path: 'a' } },
          ],
        },
        {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'toolu_1',
              content: 'no',
              is_error: true,
            },
            { type: 'text', text: 'and hurry' },
          ],
        },
      ],
    });
  });

  it('refuses an address that holds a password', async () => {
    const { error } = await run(['text'], hello, { baseUrl: 'https://a:b@host.test' });

    expect(error).toBeInstanceOf(ConfigError);
  });
});

describe('anthropic reply', () => {
  it('assembles tool input from partial JSON', async () => {
    const { events } = await run(['fragmented-tool-call']);

    expect(events[0]).toEqual({
      type: 'tool_call',
      id: 'toolu_1',
      name: 'read_file',
      input: { path: 'a.ts' },
    });
  });

  it('keeps multiple tool_use blocks apart, in order after the text', async () => {
    const { events } = await run(['two-tool-calls']);

    expect(events).toEqual([
      { type: 'text_delta', text: 'Looking.' },
      { type: 'tool_call', id: 'toolu_1', name: 'read_file', input: { path: 'a.ts' } },
      { type: 'tool_call', id: 'toolu_2', name: 'list_files', input: { path: '.' } },
      { type: 'usage', in: 5, out: 20 },
      { type: 'done', stopReason: 'tool_use' },
    ]);
  });

  it('passes thinking through as reasoning, keeping block order', async () => {
    const { events } = await run(['thinking']);

    expect(events).toEqual([
      { type: 'reasoning_delta', text: 'Let me ' },
      { type: 'reasoning_delta', text: 'look.' },
      {
        type: 'reasoning_done',
        text: 'Let me look.',
        providerData: {
          type: 'thinking',
          thinking: 'Let me look.',
          signature: 'sig-abc',
        },
      },
      {
        type: 'reasoning_done',
        text: '',
        providerData: { type: 'redacted_thinking', data: 'opaque-data' },
      },
      { type: 'tool_call', id: 'toolu_1', name: 'read_file', input: { path: 'a.ts' } },
      {
        type: 'reasoning_done',
        text: '',
        providerData: { type: 'thinking', thinking: '', signature: 'sig-def' },
      },
      { type: 'tool_call', id: 'toolu_2', name: 'list_files', input: {} },
      { type: 'usage', in: 113, out: 30, cached: 100 },
      { type: 'done', stopReason: 'tool_use' },
    ]);
  });

  it('drops a tool call cut off by the token limit', async () => {
    const { events, error } = await run(['cut-by-max-tokens']);

    expect(error).toBeUndefined();
    expect(events.filter((e) => e.type === 'tool_call')).toHaveLength(1);
    expect(events.at(-1)).toEqual({ type: 'done', stopReason: 'max_tokens' });
  });

  it('runs no tool when the model refuses', async () => {
    const { events } = await run(['refusal']);

    expect(events.filter((e) => e.type === 'tool_call')).toHaveLength(0);
    expect(events.at(-1)).toEqual({ type: 'done', stopReason: 'other' });
  });

  it('rejects broken tool input as a StreamError', async () => {
    server.reply({
      chunks: [anthropicFixture('fragmented-tool-call').replace('.ts\\"}', '.ts\\"')],
    });
    const iterate = async () => {
      const signal = new AbortController().signal;
      for await (const e of make().stream(hello, signal)) void e;
    };

    await expect(iterate()).rejects.toBeInstanceOf(StreamError);
  });
});

describe('anthropic errors', () => {
  it('retries an overloaded error sent inside the stream', async () => {
    const { events, error } = await run(['overloaded', 'text']);

    expect(error).toBeUndefined();
    expect(server.requests).toHaveLength(2);
    expect(events.filter((e) => e.type === 'usage')).toHaveLength(1);
  });

  it('retries HTTP 529 and gives up after four tries', async () => {
    server.reply({ status: 529 });
    const iterate = async () => {
      const signal = new AbortController().signal;
      for await (const e of make().stream(hello, signal)) void e;
    };

    await expect(iterate()).rejects.toMatchObject({ status: 529 });
    expect(server.requests).toHaveLength(4);
  });

  it.each([
    ['authentication_error', 'bad key', AuthError],
    ['rate_limit_error', 'slow down', RateLimitError],
    ['invalid_request_error', 'prompt is too long: 9 > 1', ContextLengthError],
    ['invalid_request_error', 'bad field', ProviderError],
    ['something_new', 'odd', StreamError],
  ])('maps a %s stream error (%s)', async (type, message, expected) => {
    server.reply({ chunks: [sse('error', { error: { type, message } })] });
    const iterate = async () => {
      const signal = new AbortController().signal;
      for await (const e of make().stream(hello, signal)) void e;
    };

    await expect(iterate()).rejects.toBeInstanceOf(expected);
  });
});

describe('anthropic models and connection', () => {
  const model = {
    id: 'claude-test',
    max_input_tokens: 500_000,
    max_tokens: 64_000,
    capabilities: { image_input: { supported: true }, thinking: { supported: false } },
  };
  const page = (data: object[], has_more: boolean) => ({
    headers: { 'content-type': 'application/json' },
    chunks: [JSON.stringify({ data, has_more, last_id: 'claude-test' })],
  });

  it('reads every page of the model list and uses the limits', async () => {
    server.reply(page([model], true), page([{ id: 'claude-other' }], false));
    const provider = make();

    const models = await provider.listModels?.();

    expect(models?.map((m) => m.id)).toEqual(['claude-test', 'claude-other']);
    expect(server.requests.map((r) => r.url)).toEqual([
      '/v1/models?limit=1000',
      '/v1/models?limit=1000&after_id=claude-test',
    ]);
    expect(provider.capabilities('claude-test')).toEqual({
      contextWindow: 500_000,
      maxOutput: 64_000,
      nativeTools: true,
      vision: true,
      reasoning: false,
    });
  });

  it('lets user overrides win over the list', () => {
    const provider = make({
      defaultCaps: { maxOutput: 8000 },
      capOverrides: { contextWindow: 9 },
    });

    expect(provider.capabilities('x')).toMatchObject({
      maxOutput: 8000,
      contextWindow: 9,
      nativeTools: true,
    });
  });

  it('tests the connection with one tiny chat and no retry', async () => {
    server.reply({ status: 529 });

    const result = await make({ testModel: 'claude-test' }).testConnection();

    expect(result.ok).toBe(false);
    expect(server.requests).toHaveLength(1);
    expect(sent()).toMatchObject({ max_tokens: 16 });
  });

  it('tests the connection with the model list when there is no test model', async () => {
    server.reply(page([model], false));

    expect(await make().testConnection()).toEqual({ ok: true });
  });
});

const start = sse('message_start', {
  message: { usage: { input_tokens: 5, cache_read_input_tokens: 100 } },
});
const block = (index: number, content_block: object, ...deltas: object[]) =>
  sse('content_block_start', { index, content_block }) +
  deltas.map((delta) => sse('content_block_delta', { index, delta })).join('') +
  sse('content_block_stop', { index });
const tool = (index: number, json: string) =>
  block(
    index,
    { type: 'tool_use', id: 'toolu_1', name: 'read_file' },
    { type: 'input_json_delta', partial_json: json },
  );
const ending = (stop_reason: string, usage: object = { output_tokens: 2 }) =>
  sse('message_delta', { delta: { stop_reason }, usage }) + sse('message_stop', {});

async function collect(body: string, hang?: 'stall') {
  server.reply({ chunks: [body], hang });
  const events: StreamEvent[] = [];
  const signal = new AbortController().signal;
  for await (const e of make({ timeoutMs: 100 }).stream(hello, signal)) events.push(e);
  return events;
}

describe('anthropic edge cases', () => {
  const replay = (content: Block[]) =>
    run(['text'], {
      model: 'claude-test',
      messages: [...hello.messages, { role: 'assistant', content }],
    });

  it('sends thinking from a reply back unchanged and in order', async () => {
    const { events } = await run(['thinking']);
    const thoughts = events.flatMap((e) =>
      e.type === 'reasoning_done'
        ? [{ type: 'reasoning' as const, text: e.text, providerData: e.providerData }]
        : [],
    );

    await replay(thoughts);

    expect(sent()).toMatchObject({
      messages: [{}, { content: thoughts.map((t) => t.providerData) }],
    });
  });

  it('does not send back thinking that never got its signature', async () => {
    await replay([
      {
        type: 'reasoning',
        text: 'cut',
        providerData: { type: 'thinking', thinking: 'cut', signature: '' },
      },
      { type: 'text', text: 'ok' },
    ]);

    expect(sent()).toMatchObject({
      messages: [{}, { content: [{ type: 'text', text: 'ok' }] }],
    });
  });

  it('makes foreign tool ids acceptable and fills an empty error result', async () => {
    await run(['text'], {
      model: 'claude-test',
      messages: [
        {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'fn.a:1', name: 'x', input: {} }],
        },
        {
          role: 'user',
          content: [
            { type: 'tool_result', toolUseId: 'fn.a:1', content: '', isError: true },
          ],
        },
      ],
    });

    expect(sent()).toMatchObject({
      messages: [
        { content: [{ id: 'fn_a_1' }] },
        { content: [{ tool_use_id: 'fn_a_1', content: 'Error' }] },
      ],
    });
  });

  it('drops a cut tool call when the context window runs out', async () => {
    const events = await collect(
      start + tool(0, '{"pa') + ending('model_context_window_exceeded'),
    );

    expect(events.filter((e) => e.type === 'tool_call')).toHaveLength(0);
    expect(events.at(-1)).toEqual({ type: 'done', stopReason: 'max_tokens' });
  });

  it('finishes at message_stop even if the connection stays open', async () => {
    const events = await collect(start + tool(0, '{}') + ending('tool_use'), 'stall');

    expect(events.at(-1)).toEqual({ type: 'done', stopReason: 'tool_use' });
  });

  it('keeps cache counts when a later update leaves them out', async () => {
    const events = await collect(
      start + ending('end_turn', { input_tokens: 5, output_tokens: 2 }),
    );

    expect(events[0]).toEqual({ type: 'usage', in: 105, out: 2, cached: 100 });
  });

  it('reports "other" after a refusal even if a call already went out', async () => {
    const text = block(1, { type: 'text' }, { type: 'text_delta', text: 'no' });
    const events = await collect(start + tool(0, '{}') + text + ending('refusal'));

    expect(events.at(-1)).toEqual({ type: 'done', stopReason: 'other' });
  });

  it('recognises the context limit message that mentions max_tokens', async () => {
    const message = 'input length and `max_tokens` exceed context limit';
    const error = { type: 'invalid_request_error', message };

    await expect(collect(sse('error', { error }))).rejects.toBeInstanceOf(
      ContextLengthError,
    );
    server.reply({ status: 400, chunks: [JSON.stringify({ type: 'error', error })] });
    const signal = new AbortController().signal;
    await expect(
      make().stream(hello, signal)[Symbol.asyncIterator]().next(),
    ).rejects.toBeInstanceOf(ContextLengthError);
  });

  it('hides the key echoed by an in-stream error', async () => {
    const message = 'bad sk-ant-test-0123456789';
    const failure: unknown = await collect(
      sse('error', { error: { type: 'invalid_request_error', message } }),
    ).catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(ProviderError);
    const { body, message: shown, cause } = failure as ProviderError;
    expect([body, shown, String(cause)].join()).not.toContain('sk-ant-test');
  });
});
