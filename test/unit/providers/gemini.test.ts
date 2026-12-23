import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AuthError,
  ContentBlockedError,
  ContextLengthError,
  ProviderError,
  RateLimitError,
  StreamError,
} from '../../../src/core/errors';
import {
  createGeminiProvider,
  type GeminiConfig,
} from '../../../src/core/providers/gemini';
import type { ChatRequest } from '../../../src/core/providers/types';
import type { Block, StreamEvent } from '../../../src/core/types';
import {
  startMockServer,
  type MockResponse,
  type MockServer,
} from '../../contract/mockServer';
import { geminiFixture } from '../../fixtures/providers/gemini';

const KEY = 'AIza-test-0123456789';
let server: MockServer;
beforeAll(async () => {
  server = await startMockServer();
});
afterAll(async () => {
  await server.close();
});

const hello: ChatRequest = {
  model: 'gemini-test',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
};

const make = (config: Partial<GeminiConfig> = {}) =>
  createGeminiProvider({
    id: 'gemini',
    baseUrl: `${server.url}/v1beta`,
    apiKey: KEY,
    retry: { sleep: async () => {} },
    ...config,
  });

async function run(
  responses: (string | MockResponse)[],
  request: ChatRequest = hello,
  config: Partial<GeminiConfig> = {},
) {
  server.reply(
    ...responses.map((r) => (typeof r === 'string' ? { chunks: [geminiFixture(r)] } : r)),
  );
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
const json = (status: number, body: object): MockResponse => ({
  status,
  headers: { 'content-type': 'application/json' },
  chunks: [JSON.stringify(body)],
});

describe('gemini request', () => {
  it('uses the SSE stream address and keeps the key out of it', async () => {
    await run(['text'], { ...hello, model: 'models/gemini-test' });

    expect(server.requests[0]?.url).toBe(
      '/v1beta/models/gemini-test:streamGenerateContent?alt=sse',
    );
    expect(server.requests[0]?.headers['x-goog-api-key']).toBe(KEY);
    expect(sent()).toEqual({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }] });
  });

  it('sends system, settings and converted function declarations', async () => {
    await run(
      ['text'],
      {
        ...hello,
        system: 'Be brief.',
        temperature: 0.2,
        maxOutput: 100,
        tools: [
          {
            name: 'read_file',
            description: 'Reads',
            inputSchema: { type: 'object', properties: { path: { type: 'string' } } },
          },
          { name: 'now', description: 'Time', inputSchema: { type: 'object' } },
        ],
      },
      { showThinking: true },
    );

    expect(sent()).toMatchObject({
      systemInstruction: { parts: [{ text: 'Be brief.' }] },
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 100,
        thinkingConfig: { includeThoughts: true },
      },
    });
    expect(sent()).toHaveProperty('tools', [
      {
        functionDeclarations: [
          {
            name: 'read_file',
            description: 'Reads',
            parameters: { type: 'OBJECT', properties: { path: { type: 'STRING' } } },
          },
          { name: 'now', description: 'Time' },
        ],
      },
    ]);
  });

  it('maps roles, function calls, responses and signatures', async () => {
    await run(['text'], {
      model: 'gemini-test',
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'go' }] },
        {
          role: 'assistant',
          content: [
            { type: 'reasoning', text: 'from elsewhere' },
            {
              type: 'tool_use',
              id: 'a',
              name: 'read_file',
              input: { path: 'x' },
              providerData: { thoughtSignature: 'sig' },
            },
            { type: 'tool_use', id: 'b', name: 'list_files', input: {} },
            { type: 'reasoning', text: '', providerData: { thoughtSignature: 'end' } },
          ],
        },
        {
          role: 'user',
          content: [
            { type: 'tool_result', toolUseId: 'a', content: 'data', isError: false },
            { type: 'tool_result', toolUseId: 'b', content: 'no', isError: true },
          ],
        },
      ],
    });

    expect(sent()).toEqual({
      contents: [
        { role: 'user', parts: [{ text: 'go' }] },
        {
          role: 'model',
          parts: [
            {
              functionCall: { id: 'a', name: 'read_file', args: { path: 'x' } },
              thoughtSignature: 'sig',
            },
            { functionCall: { id: 'b', name: 'list_files', args: {} } },
            { text: '', thoughtSignature: 'end' },
          ],
        },
        {
          role: 'user',
          parts: [
            {
              functionResponse: {
                id: 'a',
                name: 'read_file',
                response: { output: 'data' },
              },
            },
            {
              functionResponse: {
                id: 'b',
                name: 'list_files',
                response: { error: 'no' },
              },
            },
          ],
        },
      ],
    });
  });
});

describe('gemini reply', () => {
  it('passes thoughts and signatures through and counts thinking tokens', async () => {
    const { events } = await run(['thinking']);

    expect(events).toEqual([
      { type: 'reasoning_delta', text: 'Let me ' },
      { type: 'reasoning_delta', text: 'look.' },
      { type: 'reasoning_done', text: 'Let me look.' },
      {
        type: 'tool_call',
        id: 'fc_1',
        name: 'read_file',
        input: { path: 'a.ts' },
        providerData: { thoughtSignature: 'sig-call' },
      },
      {
        type: 'reasoning_done',
        text: '',
        providerData: { thoughtSignature: 'sig-end' },
      },
      { type: 'usage', in: 100, out: 10, cached: 60 },
      { type: 'done', stopReason: 'tool_use' },
    ]);
  });

  it.each(['safety-reply', 'safety-prompt'])(
    'raises a clear, unretried error for %s',
    async (name) => {
      const { error } = await run([name]);

      expect(error).toBeInstanceOf(ContentBlockedError);
      expect((error as ContentBlockedError).userMessage).toMatch(/safety/i);
      expect(server.requests).toHaveLength(1);
    },
  );

  const finish = (finishReason: string) => ({
    chunks: [`data: ${JSON.stringify({ candidates: [{ finishReason }] })}\n\n`],
  });

  it.each([
    ['MAX_TOKENS', 'max_tokens'],
    ['OTHER', 'other'],
    ['TOO_MANY_TOOL_CALLS', 'other'],
  ])('maps finish reason %s to %s', async (reason, stopReason) => {
    const { events } = await run([finish(reason)]);

    expect(events.at(-1)).toEqual({ type: 'done', stopReason });
  });

  it('retries a malformed function call', async () => {
    const { error } = await run([finish('MALFORMED_FUNCTION_CALL'), 'text']);

    expect(error).toBeUndefined();
    expect(server.requests).toHaveLength(2);
  });

  it('reports a missing thought signature as a provider error', async () => {
    const { error } = await run([finish('MISSING_THOUGHT_SIGNATURE')]);

    expect(error).toBeInstanceOf(ProviderError);
  });
});

describe('gemini errors', () => {
  const failure = (code: number, message: string, details: object[] = []) => ({
    error: { code, message, details },
  });

  it.each([
    [
      'a bad key',
      failure(400, 'API key not valid.', [{ reason: 'API_KEY_INVALID' }]),
      AuthError,
    ],
    [
      'too much input',
      failure(
        400,
        'The input token count (9) exceeds the maximum number of tokens allowed (1).',
      ),
      ContextLengthError,
    ],
    ['a bad field', failure(400, 'bad field'), ProviderError],
  ])('maps %s', async (_name, body, expected) => {
    expect((await run([json(400, body)])).error).toBeInstanceOf(expected);
  });

  it('waits as long as a 429 body asks', async () => {
    const body = failure(429, 'quota', [{ retryDelay: '7s' }]);
    const { error } = await run([json(429, body)]);

    expect(error).toBeInstanceOf(RateLimitError);
    expect((error as RateLimitError).retryAfterMs).toBe(7000);
  });

  it('knows a used-up day from a busy minute', async () => {
    const quota = (id: string, retryDelay: string) =>
      failure(429, 'quota', [{ violations: [{ quotaId: id }] }, { retryDelay }]);
    const day = quota('GenerateRequestsPerDayPerProjectPerModel-FreeTier', '41053s');
    const minute = quota('GenerateRequestsPerMinutePerProjectPerModel-FreeTier', '7s');

    expect((await run([json(429, day)])).error).toMatchObject({
      retryable: false,
      userMessage: expect.stringContaining("Today's limit"),
    });
    expect((await run([json(429, minute)])).error).toMatchObject({ retryable: true });
  });

  it('knows a used-up day inside the stream too', async () => {
    const body = { error: { code: 429, message: 'requests per day exceeded' } };
    const { error } = await run([{ chunks: [`data: ${JSON.stringify(body)}\n\n`] }]);

    expect(error).toMatchObject({ name: 'RateLimitError', retryable: false });
  });

  it.each([
    [401, AuthError],
    [429, RateLimitError],
    [400, ProviderError],
    [undefined, StreamError],
  ])('maps an error inside the stream with code %s', async (code, expected) => {
    const body = { error: { code, message: `bad ${KEY}` } };
    const { error } = await run([{ chunks: [`data: ${JSON.stringify(body)}\n\n`] }]);

    expect(error).toBeInstanceOf(expected);
    expect(JSON.stringify(error) + String((error as Error).cause)).not.toContain(KEY);
  });
});

describe('gemini models and connection', () => {
  const model = {
    name: 'models/gemini-test',
    inputTokenLimit: 500_000,
    outputTokenLimit: 64_000,
    thinking: true,
    supportedGenerationMethods: ['generateContent'],
  };

  it('reads every page, skips non-chat models and uses the limits', async () => {
    const embed = { name: 'models/embed', supportedGenerationMethods: ['embedContent'] };
    server.reply(
      json(200, { models: [model, embed], nextPageToken: 'p2' }),
      json(200, { models: [{ name: 'models/gemini-other' }] }),
    );
    const provider = make();

    const models = await provider.listModels?.();

    expect(models?.map((m) => m.id)).toEqual(['gemini-test', 'gemini-other']);
    expect(server.requests.map((r) => r.url)).toEqual([
      '/v1beta/models?pageSize=1000',
      '/v1beta/models?pageSize=1000&pageToken=p2',
    ]);
    expect(provider.capabilities('gemini-test')).toMatchObject({
      contextWindow: 500_000,
      maxOutput: 64_000,
      reasoning: true,
      nativeTools: true,
    });
  });

  it('tests the connection with one tiny chat and no retry', async () => {
    server.reply({ status: 503 });

    const result = await make({ testModel: 'gemini-test' }).testConnection();

    expect(result.ok).toBe(false);
    expect(server.requests).toHaveLength(1);
  });

  it('tests the connection with the model list when there is no test model', async () => {
    server.reply(json(200, { models: [model] }));

    expect(await make().testConnection()).toEqual({ ok: true });
  });
});

describe('gemini edge cases', () => {
  const chunk = (data: object) => ({ chunks: [`data: ${JSON.stringify(data)}\n\n`] });
  const reply = (parts: object[], extra: object = {}) =>
    chunk({ candidates: [{ content: { parts }, finishReason: 'STOP' }], ...extra });

  it('sends signed thoughts and signed text back as received', async () => {
    const first = await run([
      reply([
        { text: 'hmm', thought: true, thoughtSignature: 's1' },
        { text: 'Done.', thoughtSignature: 's2' },
      ]),
    ]);
    const content = first.events.flatMap((e): Block[] => {
      if (e.type === 'text_delta') return [{ type: 'text', text: e.text }];
      if (e.type !== 'reasoning_done') return [];
      return [{ type: 'reasoning', text: e.text, providerData: e.providerData }];
    });

    await run(['text'], { ...hello, messages: [{ role: 'assistant', content }] });

    expect(sent()).toEqual({
      contents: [
        {
          role: 'model',
          parts: [
            { text: 'hmm', thought: true, thoughtSignature: 's1' },
            { text: 'Done.' },
            { text: '', thoughtSignature: 's2' },
          ],
        },
      ],
    });
  });

  it('treats null arguments as none', async () => {
    const { events } = await run([reply([{ functionCall: { name: 'x', args: null } }])]);

    expect(events[0]).toMatchObject({ type: 'tool_call', input: {} });
  });

  it('estimates usage when the counts are unusable', async () => {
    const usageMetadata = { promptTokenCount: 'many' };
    const { events } = await run([reply([{ text: 'a' }], { usageMetadata })]);

    expect(events).toContainEqual(expect.objectContaining({ estimated: true }));
  });

  it('keeps only a short code as the block reason', async () => {
    const promptFeedback = { blockReason: `free text ${KEY}` };
    const { error } = await run([chunk({ promptFeedback })]);

    expect((error as ContentBlockedError).reason).toBe('UNKNOWN');
  });

  it('stops reading a model list that never ends', async () => {
    server.reply(json(200, { models: [], nextPageToken: 'again' }));

    await make().listModels?.();

    expect(server.requests).toHaveLength(20);
  });
});
