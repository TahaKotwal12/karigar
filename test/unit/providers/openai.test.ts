import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AbortedError,
  AuthError,
  ConfigError,
  ContextLengthError,
  ProviderError,
  RateLimitError,
  StreamError,
  TimeoutError,
} from '../../../src/core/errors';
import {
  createOpenAICompatibleProvider,
  type OpenAIConfig,
} from '../../../src/core/providers/openai-compatible';
import type { ChatRequest } from '../../../src/core/providers/types';
import type { StreamEvent } from '../../../src/core/types';
import { startMockServer, type MockServer } from '../../contract/mockServer';
import { openaiFixture } from '../../fixtures/providers/openai';

const KEY = 'sk-openai-SECRET-0123456789';
const request: ChatRequest = {
  model: 'm',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
};

let server: MockServer;
beforeAll(async () => {
  server = await startMockServer();
});
afterAll(async () => {
  await server.close();
});

const make = (extra: Partial<OpenAIConfig> = {}) =>
  createOpenAICompatibleProvider({
    id: 'p',
    baseUrl: `${server.url}/v1/`,
    apiKey: KEY,
    retry: { sleep: async () => {} },
    ...extra,
  });

async function collect(provider = make(), chat = request) {
  const events: StreamEvent[] = [];
  for await (const e of provider.stream(chat, new AbortController().signal)) {
    events.push(e);
  }
  return events;
}

async function play(fixture: string, provider = make(), chat = request) {
  server.reply({ chunks: [openaiFixture(fixture)] });
  return collect(provider, chat);
}

const calls = (events: StreamEvent[]) =>
  events.flatMap((e) => (e.type === 'tool_call' ? [e] : []));

const sentBody = () => JSON.parse(server.requests[0]?.body ?? '{}') as unknown;

describe('openai-compatible replies', () => {
  it.each(['whole-calls-no-id-no-index', 'same-index'])(
    'keeps two calls apart and gives them ids: %s',
    async (fixture) => {
      const found = calls(await play(fixture));

      expect(found.map((c) => [c.name, c.input])).toEqual([
        ['read_file', { path: 'a.ts' }],
        ['list_files', { path: '.' }],
      ]);
      expect(new Set(found.map((c) => c.id)).size).toBe(2);
      expect(found.every((c) => c.id.length > 0)).toBe(true);
    },
  );

  it('never reuses a made-up id across replies', async () => {
    const first = calls(await play('whole-calls-no-id-no-index'));
    const second = calls(await play('whole-calls-no-id-no-index'));

    expect(first[0]?.id).not.toBe(second[0]?.id);
  });

  it('streams reasoning_content and then one finished block', async () => {
    const events = await play('reasoning');

    expect(events.map((e) => e.type)).toEqual([
      'reasoning_delta',
      'reasoning_delta',
      'text_delta',
      'reasoning_done',
      'usage',
      'done',
    ]);
    expect(events[3]).toEqual({ type: 'reasoning_done', text: 'Let me think.' });
  });

  it('reads OpenRouter comments, reasoning and cached tokens', async () => {
    const events = await play('openrouter');

    expect(events).toContainEqual({ type: 'reasoning_delta', text: 'hm' });
    expect(events).toContainEqual({ type: 'usage', in: 9, out: 3, cached: 4 });
    expect(events.filter((e) => e.type === 'done')).toHaveLength(1);
  });

  it('drops a half tool call when the reply hit the length limit', async () => {
    const events = await play('cut-by-length');

    expect(calls(events)).toEqual([]);
    expect(events.at(-1)).toEqual({ type: 'done', stopReason: 'max_tokens' });
  });

  it.each([
    [{ code: 429, message: 'slow down' }, RateLimitError],
    [{ code: 401, message: 'bad' }, AuthError],
    [{ code: 502, message: 'upstream' }, ProviderError],
    [
      { code: 400, metadata: { error_type: 'context_length_exceeded' } },
      ContextLengthError,
    ],
    [{ message: 'unknown trouble' }, StreamError],
  ])('maps a mid-stream error %o', async (error, type) => {
    server.reply({ chunks: [`data: ${JSON.stringify({ error })}\n\n`] });

    await expect(collect(make({ retry: { maxTries: 1 } }))).rejects.toBeInstanceOf(type);
  });

  it('hides the key when a mid-stream error quotes it', async () => {
    const error = { code: 400, message: `bad key ${KEY}` };
    server.reply({ chunks: [`data: ${JSON.stringify({ error })}\n\n`] });

    const failure = await collect().catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(ProviderError);
    expect(JSON.stringify(failure)).not.toContain(KEY);
    expect((failure as ProviderError).body).toContain('[redacted]');
  });

  it('hides a secret custom header value in errors', async () => {
    server.reply({ status: 400, chunks: ['you sent header-SECRET-value'] });
    const provider = make({ headers: { 'x-extra': 'header-SECRET-value' } });

    const failure = await collect(provider).catch((e: unknown) => e);

    expect((failure as ProviderError).body).toBe('you sent [redacted]');
  });
});

describe('openai-compatible requests', () => {
  const history: ChatRequest = {
    model: 'm',
    system: 'be brief',
    temperature: 0,
    maxOutput: 100,
    tools: [{ name: 'read_file', description: 'Reads', inputSchema: { type: 'object' } }],
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'hi' }] },
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'why' },
          { type: 'tool_use', id: 't1', name: 'read_file', input: { path: 'a' } },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', toolUseId: 't1', content: 'A', isError: false },
          { type: 'text', text: 'go on' },
        ],
      },
    ],
  };

  it('sends history, tools and limits in the documented shape', async () => {
    await play('text', make(), history);

    expect(sentBody()).toEqual({
      model: 'm',
      stream: true,
      temperature: 0,
      max_tokens: 100,
      tools: [
        {
          type: 'function',
          function: {
            name: 'read_file',
            description: 'Reads',
            parameters: { type: 'object' },
          },
        },
      ],
      messages: [
        { role: 'system', content: 'be brief' },
        { role: 'user', content: 'hi' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 't1',
              type: 'function',
              function: { name: 'read_file', arguments: '{"path":"a"}' },
            },
          ],
        },
        { role: 'tool', tool_call_id: 't1', content: 'A' },
        { role: 'user', content: 'go on' },
      ],
    });
  });

  it('follows the provider options when set', async () => {
    const provider = make({
      streamUsage: true,
      maxTokensField: 'max_completion_tokens',
      echoReasoning: true,
    });

    await play('text', provider, history);

    expect(sentBody()).toMatchObject({
      stream_options: { include_usage: true },
      max_completion_tokens: 100,
      messages: [{}, {}, { reasoning_content: 'why' }, {}, {}],
    });
  });

  it('adds custom headers and query parameters, with an api-key header', async () => {
    const provider = make({
      authStyle: 'api-key',
      headers: { 'x-title': 'Karigar' },
      queryParams: { 'api-version': '2025-01-01' },
    });

    await play('text', provider);

    expect(server.requests[0]?.url).toBe('/v1/chat/completions?api-version=2025-01-01');
    expect(server.requests[0]?.headers).toMatchObject({
      'api-key': KEY,
      'x-title': 'Karigar',
    });
    expect(server.requests[0]?.headers.authorization).toBeUndefined();
  });

  it('sends no auth header when there is no key', async () => {
    await play('text', make({ apiKey: undefined }));

    expect(server.requests[0]?.headers.authorization).toBeUndefined();
  });

  it('throws ConfigError when the base URL is not a web address', async () => {
    for (const baseUrl of ['', 'not a url', 'file:///etc']) {
      await expect(collect(make({ baseUrl }))).rejects.toBeInstanceOf(ConfigError);
    }
  });
});

describe('openai-compatible models and connection', () => {
  const json = (value: unknown) => ({
    headers: { 'content-type': 'application/json' },
    chunks: [JSON.stringify(value)],
  });
  const openRouterModel = {
    id: 'a/b',
    context_length: 100_000,
    supported_parameters: ['tools', 'reasoning'],
    top_provider: { max_completion_tokens: 8000 },
    architecture: { input_modalities: ['text', 'image'] },
    pricing: { prompt: '0.000003', completion: '-1' },
  };

  it('lists models with metadata and uses it for capabilities', async () => {
    server.reply(json({ data: [openRouterModel, { id: 'plain' }, { nonsense: 1 }] }));
    const provider = make({ defaultCaps: { contextWindow: 5 } });

    const models = await provider.listModels!();

    expect(server.requests[0]?.url).toBe('/v1/models');
    expect(models.map((m) => m.id)).toEqual(['a/b', 'plain']);
    expect(provider.capabilities('a/b')).toEqual({
      contextWindow: 100_000,
      maxOutput: 8000,
      nativeTools: true,
      vision: true,
      reasoning: true,
      inputPricePerM: 3,
    });
    expect(provider.capabilities('plain').contextWindow).toBe(5);
  });

  it('accepts a bare array of models', async () => {
    server.reply(json([{ id: 'x' }]));

    expect(await make().listModels!()).toEqual([{ id: 'x', caps: {} }]);
  });

  it('uses safe defaults for unknown models and lets the user override', () => {
    expect(make().capabilities('?')).toEqual({
      contextWindow: 32_000,
      maxOutput: 4096,
      nativeTools: false,
      vision: false,
      reasoning: false,
    });
    expect(make({ capOverrides: { nativeTools: true } }).capabilities('?')).toMatchObject(
      {
        nativeTools: true,
      },
    );
  });

  it('throws StreamError when the model list is not JSON', async () => {
    server.reply({ chunks: ['<html>'] });

    await expect(make().listModels!()).rejects.toBeInstanceOf(StreamError);
  });

  it('tests with a tiny chat when a model is known', async () => {
    server.reply({ chunks: [openaiFixture('text')] });

    expect(await make({ testModel: 'm' }).testConnection()).toEqual({ ok: true });
    expect(server.requests[0]?.url).toBe('/v1/chat/completions');
  });

  it.each([{}, { testModel: 'm' }])(
    'reports a bad key without throwing %o',
    async (extra) => {
      server.reply({ status: 401 });

      const result = await make(extra).testConnection();

      expect(result).toMatchObject({ ok: false });
      expect(!result.ok && result.error).toBeInstanceOf(AuthError);
      expect(server.requests).toHaveLength(1);
    },
  );
});

describe('openai-compatible sparse fragments', () => {
  it('accepts a call whose first fragment has no arguments field', async () => {
    const frame = (call: object, finish: string | null = null) =>
      `data: ${JSON.stringify({
        choices: [{ delta: { tool_calls: [call] }, finish_reason: finish }],
      })}

`;
    server.reply({
      chunks: [
        frame({ index: 0, id: 'a', function: { name: 'list_files' } }),
        frame({ index: 0 }, 'tool_calls'),
      ],
    });

    expect(calls(await collect())).toEqual([
      { type: 'tool_call', id: 'a', name: 'list_files', input: {} },
    ]);
  });
});

describe('openai-compatible review fixes', () => {
  const frames = (...deltas: object[]) => ({
    chunks: [
      ...deltas.map((delta) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`),
      'data: [DONE]\n\n',
    ],
  });
  const part = (call: object) => ({ tool_calls: [call] });
  const named = (events: StreamEvent[]) => calls(events).map((c) => [c.name, c.input]);

  it('keeps calls apart when the first has no arguments, id or index', async () => {
    server.reply(
      frames(
        part({ function: { name: 'a' } }),
        part({ function: { name: 'b', arguments: '{"x":1}' } }),
      ),
    );

    expect(named(await collect())).toEqual([
      ['a', {}],
      ['b', { x: 1 }],
    ]);
  });

  it('joins fragments when the id arrives late and there is no index', async () => {
    server.reply(
      frames(
        part({ function: { name: 'a', arguments: '{"x":' } }),
        part({ id: 'late', function: { arguments: '1}' } }),
      ),
    );

    const found = calls(await collect());

    expect(found).toEqual([
      { type: 'tool_call', id: 'late', name: 'a', input: { x: 1 } },
    ]);
  });

  it.each([
    [{ code: 'invalid_api_key' }, AuthError, 1],
    [{ type: 'authentication_error' }, AuthError, 1],
    [{ code: 'rate_limit_exceeded' }, RateLimitError, 4],
    [{ code: 'insufficient_quota' }, ProviderError, 1],
    [{ type: 'invalid_request_error' }, ProviderError, 1],
    [{ type: 'server_error' }, ProviderError, 4],
  ])('maps a named mid-stream error %o', async (error, type, tries) => {
    server.reply({ chunks: [`data: ${JSON.stringify({ error })}\n\n`] });

    await expect(collect()).rejects.toBeInstanceOf(type);
    expect(server.requests).toHaveLength(tries);
  });

  it.each([{}, { prompt_tokens: 3, completion_tokens: null }])(
    'estimates usage when the server sends %o',
    async (usage) => {
      server.reply({
        chunks: [`data: ${JSON.stringify({ choices: [], usage })}\n\ndata: [DONE]\n\n`],
      });

      expect(await collect()).toContainEqual(
        expect.objectContaining({ type: 'usage', estimated: true }),
      );
    },
  );

  it('keeps a query string that is part of the base URL', async () => {
    await play('text', make({ baseUrl: `${server.url}/v1/?api-version=7` }));

    expect(server.requests[0]?.url).toBe('/v1/chat/completions?api-version=7');
  });

  it.each(['http://user:SECRETPASS@host/v1', 'http://[SECRETPASS'])(
    'rejects %s without keeping it in the error',
    async (baseUrl) => {
      const failure = await collect(make({ baseUrl })).catch((e: unknown) => e);

      expect(failure).toBeInstanceOf(ConfigError);
      expect((failure as ConfigError).cause).toBeUndefined();
    },
  );

  it('hides a key written into the base URL query', async () => {
    server.reply({ status: 400, chunks: ['saw url-SECRET-123'] });
    const provider = make({ baseUrl: `${server.url}/v1?key=url-SECRET-123` });

    const failure = await collect(provider).catch((e: unknown) => e);

    expect((failure as ProviderError).body).toBe('saw [redacted]');
  });

  it('hides the key in model list errors', async () => {
    server.reply({ status: 500, chunks: [`bad ${KEY}`] });

    const failure = await make().listModels!().catch((e: unknown) => e);

    expect((failure as ProviderError).body).toBe('bad [redacted]');
  });

  it('times out and aborts while loading the model list', async () => {
    server.reply({ hang: 'no-response' });
    const controller = new AbortController();
    const aborted = make().listModels!(controller.signal);
    setTimeout(() => controller.abort(), 20);

    await expect(aborted).rejects.toBeInstanceOf(AbortedError);
    await expect(make({ timeoutMs: 40 }).listModels!()).rejects.toBeInstanceOf(
      TimeoutError,
    );
  });

  it('tries only once when testing the connection', async () => {
    server.reply({ status: 500 });

    expect(await make({ testModel: 'm' }).testConnection()).toMatchObject({ ok: false });
    expect(server.requests).toHaveLength(1);
  });
});
