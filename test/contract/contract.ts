import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  AbortedError,
  AuthError,
  ConfigError,
  ProviderError,
  RateLimitError,
  StreamError,
  TimeoutError,
} from '../../src/core/errors';
import { createLogger, type LogEntry } from '../../src/core/logger';
import type { LLMProvider, ProviderConfig } from '../../src/core/providers/types';
import type { StreamEvent } from '../../src/core/types';
import { startMockServer, type MockResponse, type MockServer } from './mockServer';

/** Each adapter supplies these replies in its own wire format. */
export interface ContractScripts {
  /** Text "Hel" then "lo", with usage in=5 out=2. */
  text: MockResponse;
  /** read_file {"path":"a.ts"} with the arguments split into pieces. */
  fragmentedToolCall: MockResponse;
  /** read_file {"path":"a.ts"} then list_files {"path":"."}. */
  twoToolCalls: MockResponse;
  /** Text only, no usage numbers. */
  noUsage: MockResponse;
  malformedJson: MockResponse;
  /** Valid start, then the stream just ends. */
  truncated: MockResponse;
  /** One text piece "Hel", then silence. */
  stall: MockResponse;
}

export interface ContractOptions {
  name: string;
  createProvider: (config: ProviderConfig) => LLMProvider;
  scripts: ContractScripts;
}

const KEY = 'sk-contract-SECRET-0123456789';
const request = {
  model: 'test-model',
  messages: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'hi' }] }],
};

export function describeProviderContract(options: ContractOptions): void {
  const { name, createProvider, scripts } = options;

  describe(`provider contract: ${name}`, () => {
    let server: MockServer;
    beforeAll(async () => {
      server = await startMockServer();
    });
    afterAll(async () => {
      await server.close();
    });

    const setup = (overrides: Partial<ProviderConfig> = {}) => {
      const delays: number[] = [];
      const logs: LogEntry[] = [];
      const provider = createProvider({
        id: 'contract',
        baseUrl: server.url,
        apiKey: KEY,
        // Identity redactor: the adapter itself must not hand the key to the logger.
        logger: createLogger({
          sink: (e) => logs.push(e),
          redact: (t) => t,
          level: 'debug',
        }),
        retry: { sleep: async (ms) => void delays.push(ms) },
        ...overrides,
      });
      return { provider, delays, logs };
    };

    const run = async (provider: LLMProvider, signal = new AbortController().signal) => {
      const events: StreamEvent[] = [];
      let error: unknown;
      try {
        for await (const event of provider.stream(request, signal)) events.push(event);
      } catch (caught) {
        error = caught;
      }
      return { events, error };
    };

    const play = async (...responses: MockResponse[]) => {
      server.reply(...responses.map((r) => ({ splitBytes: 7, ...r })));
      const context = setup();
      return { ...context, ...(await run(context.provider)) };
    };

    it('1: streams text in order and then done', async () => {
      const { events, error } = await play(scripts.text);

      expect(error).toBeUndefined();
      expect(events.filter((e) => e.type === 'text_delta')).toEqual([
        { type: 'text_delta', text: 'Hel' },
        { type: 'text_delta', text: 'lo' },
      ]);
      expect(events.at(-1)).toEqual({ type: 'done', stopReason: 'end' });
      expect(events.filter((e) => e.type === 'done')).toHaveLength(1);
      expect(events.filter((e) => e.type === 'usage')).toHaveLength(1);
    });

    it('2: assembles a fragmented tool call', async () => {
      const { events } = await play(scripts.fragmentedToolCall);

      expect(events.filter((e) => e.type === 'tool_call')).toEqual([
        {
          type: 'tool_call',
          id: expect.any(String),
          name: 'read_file',
          input: { path: 'a.ts' },
        },
      ]);
      expect(events.at(-1)).toEqual({ type: 'done', stopReason: 'tool_use' });
    });

    it('3: keeps two tool calls in one turn apart', async () => {
      const { events } = await play(scripts.twoToolCalls);
      const calls = events.flatMap((e) => (e.type === 'tool_call' ? [e] : []));

      expect(calls.map((c) => [c.name, c.input])).toEqual([
        ['read_file', { path: 'a.ts' }],
        ['list_files', { path: '.' }],
      ]);
      expect(new Set(calls.map((c) => c.id)).size).toBe(2);
    });

    it('4: reports usage, or flags it as estimated when missing', async () => {
      const first = await play(scripts.text);
      const second = await play(scripts.noUsage);
      const reported = first.events.find((e) => e.type === 'usage');

      expect(reported).toMatchObject({ in: 5, out: 2 });
      expect(reported).not.toHaveProperty('estimated', true);
      expect(second.events.find((e) => e.type === 'usage')).toMatchObject({
        estimated: true,
      });
    });

    it('5a: maps 401 to AuthError without retrying', async () => {
      const { error } = await play({ status: 401 });

      expect(error).toBeInstanceOf(AuthError);
      expect(server.requests).toHaveLength(1);
    });

    it('5b: maps 429 to RateLimitError and honours retry-after', async () => {
      const { error, delays } = await play({
        status: 429,
        headers: { 'retry-after': '2' },
      });

      expect(error).toBeInstanceOf(RateLimitError);
      expect((error as RateLimitError).retryAfterMs).toBe(2000);
      expect(delays[0]).toBe(2000);
      expect(delays).toHaveLength(7);
      expect(delays.every((ms) => ms >= 2000)).toBe(true);
    });

    it('5c: retries a 5xx with growing waits', async () => {
      const { error, events, delays } = await play(
        { status: 500 },
        { status: 503 },
        scripts.text,
      );

      expect(error).toBeUndefined();
      expect(events.at(-1)).toMatchObject({ type: 'done' });
      expect(delays).toHaveLength(2);
      expect(delays[1]).toBeGreaterThan(delays[0] ?? Infinity);
    });

    it('5e: refuses a redirect without retrying', async () => {
      const { error } = await play({
        status: 307,
        headers: { location: 'http://127.0.0.1:9/elsewhere' },
      });

      expect(error).toBeInstanceOf(ConfigError);
      expect(server.requests).toHaveLength(1);
    });

    it.each(['no-response', 'stall'] as const)(
      '5d: raises TimeoutError when the server goes quiet (%s)',
      async (hang) => {
        server.reply({ ...scripts.stall, hang });
        const { provider } = setup({ timeoutMs: 60 });

        expect((await run(provider)).error).toBeInstanceOf(TimeoutError);
        await vi.waitFor(() => expect(server.openResponses()).toBe(0));
      },
    );

    it('6: stops quickly and cleanly when aborted', async () => {
      server.reply(scripts.stall);
      const controller = new AbortController();
      const { provider } = setup();
      const started = Date.now();
      let error: unknown;
      try {
        for await (const event of provider.stream(request, controller.signal)) {
          if (event.type === 'text_delta') controller.abort();
        }
      } catch (caught) {
        error = caught;
      }

      expect(error).toBeInstanceOf(AbortedError);
      expect(Date.now() - started).toBeLessThan(1000);
      await vi.waitFor(() => expect(server.openResponses()).toBe(0));
    });

    it('6b: sends nothing when already aborted', async () => {
      server.reply(scripts.text);
      const { error } = await run(setup().provider, AbortSignal.abort());

      expect(error).toBeInstanceOf(AbortedError);
      expect(server.requests).toHaveLength(0);
    });

    it.each(['malformedJson', 'truncated'] as const)(
      '7: raises StreamError for a %s stream',
      async (kind) => {
        expect((await play(scripts[kind])).error).toBeInstanceOf(StreamError);
      },
    );

    it.each([false, true])(
      '7b: does not replay output after a broken stream (cut: %s)',
      async (cut) => {
        const { error, events } = await play({ ...scripts.truncated, cut });

        expect(error).toBeInstanceOf(StreamError);
        expect(events).toEqual([{ type: 'text_delta', text: 'Hel' }]);
        expect(server.requests).toHaveLength(1);
      },
    );

    it('8: never puts the API key in errors or logs', async () => {
      const { error, logs } = await play({ status: 400, chunks: [`bad key ${KEY}`] });

      // Proves the check is meaningful: the key really was sent (header or URL).
      expect(JSON.stringify(server.requests[0])).toContain(KEY);
      expect(error).toBeInstanceOf(ProviderError);
      const failure = error as ProviderError;
      const everything = [
        failure.message,
        failure.userMessage,
        failure.stack,
        failure.body,
        String(failure.cause),
        JSON.stringify(failure),
        JSON.stringify(logs),
      ].join('\n');
      expect(logs.length).toBeGreaterThan(0);
      expect(everything).not.toContain(KEY);
    });
  });
}
