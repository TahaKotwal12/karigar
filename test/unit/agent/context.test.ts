import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { budgetFor, ContextManager } from '../../../src/core/agent/context';
import { CONDENSE_PROMPT } from '../../../src/core/agent/condense';
import { streamWithRecovery } from '../../../src/core/agent/recovery';
import {
  estimateRequest,
  estimateTokens,
  TokenCalibrator,
} from '../../../src/core/agent/tokens';
import { AbortedError, ContextLengthError, NetworkError } from '../../../src/core/errors';
import { FakeProvider, type FakeStep } from '../../../src/core/providers/fake';
import type { Block, Message } from '../../../src/core/types';

const signal = new AbortController().signal;
const say = (text: string): FakeStep[] => [{ type: 'text_delta', text }];
const user = (text: string): Message => ({
  role: 'user',
  content: [{ type: 'text', text }],
});

/** One tool call and its result. */
const turn = (id: number, size: number): Message[] => [
  {
    role: 'assistant',
    content: [
      { type: 'reasoning', text: 'hmm', providerData: 'sig' },
      { type: 'tool_use', id: `t${id}`, name: 'read_file', input: { path: `f${id}` } },
    ],
  },
  {
    role: 'user',
    content: [
      {
        type: 'tool_result',
        toolUseId: `t${id}`,
        content: `START${id} ${'x'.repeat(size)} END${id}`,
        isError: false,
      },
    ],
  },
];
const history = (turns: number, size: number) => [
  user('Fix the login bug'),
  ...Array.from({ length: turns }, (_, i) => turn(i, size)).flat(),
];

function manager(window: number, summaries: FakeStep[][] = []) {
  const caps = { contextWindow: window, maxOutput: 1000 };
  const summarizer = new FakeProvider(summaries, { caps });
  const context = new ContextManager({
    caps: () => ({ ...summarizer.capabilities() }),
    summarizer: { provider: summarizer, model: 'cheap' },
  });
  return { context, summarizer };
}
const input = (messages: Message[]) => ({ model: 'big', system: 'sys', messages });

const blocks = (messages: Message[]) => messages.flatMap((m) => m.content);
/** Every tool result must still follow the call it answers. */
function paired(messages: Message[]) {
  const seen = new Set<string>();
  for (const block of blocks(messages)) {
    if (block.type === 'tool_use') seen.add(block.id);
    if (block.type === 'tool_result' && !seen.has(block.toolUseId)) return false;
  }
  return true;
}
const textOf = (block: Block | undefined) => (block?.type === 'text' ? block.text : '');

describe('tokens', () => {
  it('estimates about four letters a token, more for other alphabets', () => {
    expect(estimateTokens('a'.repeat(400))).toBe(100);
    expect(estimateTokens('漢'.repeat(100))).toBe(100);
    expect(estimateTokens('')).toBe(0);
  });

  it('counts system, messages and tools', () => {
    const base = estimateRequest(input([user('hi')]));
    const more = estimateRequest({
      ...input([user('hi'), ...turn(1, 400)]),
      tools: [{ name: 'a', description: 'd'.repeat(400), inputSchema: {} }],
    });
    expect(more).toBeGreaterThan(base + 180);
  });

  it('moves towards what the provider reports', () => {
    const calibrator = new TokenCalibrator();
    for (let i = 0; i < 20; i++) calibrator.observe(100, { in: 150, out: 1 });
    expect(calibrator.apply(1000)).toBeGreaterThan(1450);
    expect(calibrator.apply(1000)).toBeLessThanOrEqual(1500);
  });

  it.each([[{ in: 150, out: 1, estimated: true }], [{ in: 0, out: 1 }]])(
    'ignores unusable usage %j',
    (usage) => {
      const calibrator = new TokenCalibrator();
      calibrator.observe(100, usage);
      expect(calibrator.apply(100)).toBe(100);
    },
  );

  it('does not let one odd report swing the estimate wildly', () => {
    const calibrator = new TokenCalibrator();
    for (let i = 0; i < 50; i++) calibrator.observe(100, { in: 100_000, out: 1 });
    expect(calibrator.apply(100)).toBeLessThanOrEqual(300);
  });
});

describe('budget', () => {
  it('condenses at 75% of the window', () => {
    expect(budgetFor({ contextWindow: 100_000, maxOutput: 4000 }).condenseAt).toBe(
      75_000,
    );
  });

  it('leaves room for the answer on a small or greedy model', () => {
    const budget = budgetFor({ contextWindow: 8000, maxOutput: 8000 });
    expect(budget.condenseAt).toBeLessThanOrEqual(6000);
    expect(budget.condenseAt).toBeGreaterThan(0);
  });
});

describe('ContextManager', () => {
  it('leaves a small conversation alone', async () => {
    const { context, summarizer } = manager(32_000);
    const messages = history(2, 100);
    const built = await context.build(input(messages), signal);
    expect(built.request.messages).toEqual(messages);
    expect(built.condensed).toBe(false);
    expect(summarizer.requests).toEqual([]);
  });

  it('shrinks an oversized tool result, keeping both ends', async () => {
    const { context } = manager(32_000);
    const built = await context.build(input(history(1, 200_000)), signal);
    const result = blocks(built.messages).find((b) => b.type === 'tool_result');
    const content = result?.type === 'tool_result' ? result.content : '';
    expect(content.length).toBeLessThan(30_000);
    expect(content).toContain('START0');
    expect(content).toContain('END0');
    expect(content).toContain('left out');
    expect(built.condensed).toBe(false);
  });

  it('trims old results before resorting to a summary', async () => {
    const { context, summarizer } = manager(32_000);
    const built = await context.build(input(history(8, 16_000)), signal);
    expect(summarizer.requests).toEqual([]);
    expect(estimateRequest(built.request)).toBeLessThan(24_000);
    const last = blocks(built.messages).at(-1);
    expect(last?.type === 'tool_result' && last.content.length).toBeGreaterThan(15_000);
  });

  it('summarises older turns when still over the limit', async () => {
    const { context, summarizer } = manager(8000, [
      say('GOAL: login. DONE: read files.'),
    ]);
    const messages = history(20, 6000);
    const built = await context.build(input(messages), signal);

    expect(built.condensed).toBe(true);
    expect(summarizer.requests[0]).toMatchObject({
      model: 'cheap',
      system: CONDENSE_PROMPT,
    });
    const [first] = built.messages;
    expect(first?.role).toBe('user');
    expect(textOf(first?.content[0])).toBe('Fix the login bug');
    expect(textOf(first?.content[1])).toContain('DONE: read files.');
    expect(JSON.stringify(built.messages)).toContain('END19');
    expect(built.messages.length).toBeLessThan(messages.length);
    expect(paired(built.messages)).toBe(true);
    expect(built.messages[1]?.role).toBe('assistant');
    // Changed history makes provider thinking signatures invalid.
    expect(blocks(built.messages).some((b) => b.type === 'reasoning')).toBe(false);
    expect(estimateRequest(built.request)).toBeLessThan(6000);
  });

  it('keeps the original request through a second summary', async () => {
    const { context, summarizer } = manager(8000, [say('first'), say('second')]);
    const one = await context.build(input(history(20, 6000)), signal);
    const longer = [...one.messages, ...history(20, 6000).slice(1)];
    const two = await context.build(input(longer), signal);
    const [first] = two.messages;
    expect(first?.content.map(textOf)).toEqual([
      'Fix the login bug',
      expect.stringContaining('second'),
    ]);
    expect(JSON.stringify(summarizer.requests[1])).toContain('first');
  });

  it('reports what the summary cost', async () => {
    const { context } = manager(8000, [
      [
        { type: 'text_delta', text: 's' },
        { type: 'usage', in: 500, out: 20 },
      ],
    ]);
    const built = await context.build(input(history(20, 6000)), signal);
    expect(built.summaryUsage).toEqual({ in: 500, out: 20 });
  });

  it.each([
    ['the summarizer fails', [[{ type: 'error', error: new NetworkError() }]]],
    ['the summary is empty', [say('   ')]],
  ] as [string, FakeStep[][]][])(
    'still shrinks the history when %s',
    async (_name, turns) => {
      const { context } = manager(8000, turns);
      const built = await context.build(input(history(20, 6000)), signal);
      expect(built.condensed).toBe(true);
      expect(built.warning).toContain('summary');
      expect(textOf(built.messages[0]?.content[0])).toBe('Fix the login bug');
      expect(paired(built.messages)).toBe(true);
    },
  );

  it('passes a stop through', async () => {
    const { context } = manager(8000, [[{ type: 'error', error: new AbortedError() }]]);
    await expect(context.build(input(history(20, 6000)), signal)).rejects.toThrow(
      'stopped',
    );
  });

  it('sends a copy of the condense prompt that matches the reference', () => {
    const reference = readFileSync('reference/prompts/condense.md', 'utf8');
    expect(CONDENSE_PROMPT.trim()).toBe(reference.replace(/\r\n/g, '\n').trim());
  });
});

describe('ContextLengthError recovery', () => {
  const tooLong: FakeStep[] = [{ type: 'error', error: new ContextLengthError() }];

  async function collect(turns: FakeStep[][], messages = history(6, 2000)) {
    const { context } = manager(32_000, [say('summary')]);
    const provider = new FakeProvider(turns);
    const kept: Message[][] = [];
    const events = streamWithRecovery(
      context,
      input(messages),
      (request) => provider.stream(request, signal),
      (built) => kept.push(built.messages),
      signal,
    );
    const seen: string[] = [];
    for await (const event of events) seen.push(event.type);
    return { provider, kept, seen };
  }

  it('condenses and retries once', async () => {
    const { provider, kept, seen } = await collect([tooLong, say('ok')]);
    expect(seen).toEqual(['text_delta', 'done']);
    expect(provider.requests).toHaveLength(2);
    expect(provider.requests[1]!.messages.length).toBeLessThan(
      provider.requests[0]!.messages.length,
    );
    expect(kept).toHaveLength(2);
  });

  it('gives up after the second refusal', async () => {
    await expect(collect([tooLong, tooLong])).rejects.toThrow(ContextLengthError);
  });

  it('does not retry when there is nothing to remove', async () => {
    await expect(collect([tooLong], [user('hi')])).rejects.toThrow(ContextLengthError);
  });

  it('does not repeat a reply that had already started', async () => {
    const broken: FakeStep[] = [{ type: 'text_delta', text: 'a' }, ...tooLong];
    await expect(collect([broken, say('b')])).rejects.toThrow(ContextLengthError);
  });
});
