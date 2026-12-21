// Cases from the T14 review.
import { describe, expect, it } from 'vitest';
import { ContextManager } from '../../../src/core/agent/context';
import { parseMentions } from '../../../src/core/agent/mentions';
import { streamWithRecovery } from '../../../src/core/agent/recovery';
import { loadRules } from '../../../src/core/agent/rules';
import { cutMiddle } from '../../../src/core/agent/shrink';
import { estimateRequest } from '../../../src/core/agent/tokens';
import { ContextLengthError, NetworkError } from '../../../src/core/errors';
import { FakeProvider, type FakeStep } from '../../../src/core/providers/fake';
import { wrapToolResult } from '../../../src/core/safety/injection';
import type { Block, Message } from '../../../src/core/types';
import { setup } from '../tools/setup';

const signal = new AbortController().signal;
const say = (text: string): FakeStep[] => [{ type: 'text_delta', text }];
const fails: FakeStep[] = [{ type: 'error', error: new NetworkError() }];
const user = (text: string): Message => ({
  role: 'user',
  content: [{ type: 'text', text }],
});

function turn(id: string, size: number, extra: Block[] = []): Message[] {
  return [
    {
      role: 'assistant',
      content: [...extra, { type: 'tool_use', id, name: 'read_file', input: {} }],
    },
    {
      role: 'user',
      content: [
        { type: 'tool_result', toolUseId: id, content: 'x'.repeat(size), isError: false },
      ],
    },
  ];
}
const turns = (count: number, size: number, tag = 't') =>
  Array.from({ length: count }, (_, i) => turn(`${tag}${i}`, size)).flat();

function manager(window: number, summaries: FakeStep[][] = []) {
  const summarizer = new FakeProvider(summaries, {
    caps: { contextWindow: window, maxOutput: 1000 },
  });
  const context = new ContextManager({
    caps: () => summarizer.capabilities(),
    summarizer: { provider: summarizer, model: 'cheap' },
  });
  return { context, summarizer };
}
const input = (messages: Message[], system = 'sys') => ({ model: 'm', system, messages });
const texts = (message: Message | undefined) =>
  (message?.content ?? []).map((b) => (b.type === 'text' ? b.text : ''));

describe('rules through links', () => {
  it.each([
    ['.env', 'secrets'],
    ['private.txt', 'ignore'],
  ])('does not follow a rules link to %s', async (target, words) => {
    const { fs } = setup({
      '.env': 'TOPSECRET',
      'private.txt': 'TOPSECRET',
      '.gitignore': 'private.txt',
    });
    fs.symlink('/ws/KARIGAR.md', `/ws/${target}`);
    const rules = await loadRules(fs, '/ws', 'linux');
    expect(rules.text).toBe('');
    expect(rules.warnings.join()).toContain(words);
  });

  it('still reads a rules file that git ignores', async () => {
    const { fs } = setup({ 'CLAUDE.md': 'mine', '.gitignore': 'CLAUDE.md' });
    expect((await loadRules(fs, '/ws', 'linux')).text).toContain('mine');
  });

  it('fits the rules into the room it is given', async () => {
    const { fs } = setup({ 'KARIGAR.md': 'r'.repeat(9000) });
    const rules = await loadRules(fs, '/ws', 'linux', 1000);
    expect(rules.text.length).toBeLessThan(1100);
  });
});

describe('repeated summaries', () => {
  it('keeps the earlier summary when the next one fails', async () => {
    const { context } = manager(8000, [say('FIRST FACTS'), fails]);
    const one = await context.build(input([user('goal'), ...turns(20, 6000)]), signal);
    const two = await context.build(
      input([...one.messages, ...turns(20, 6000, 'u')]),
      signal,
    );
    expect(texts(two.messages[0]).join()).toContain('FIRST FACTS');
  });

  it('does not let later messages pile up as the goal', async () => {
    const { context } = manager(8000, [say('one'), say('two')]);
    const history = [user('goal'), ...turns(10, 6000), user('LATER ASK')];
    history.push({ role: 'assistant', content: [{ type: 'text', text: 'ok' }] });
    const one = await context.build(input(history), signal);
    const two = await context.build(
      input([...one.messages, ...turns(20, 6000, 'u')]),
      signal,
    );
    expect(texts(two.messages[0])[0]).toBe('goal');
    expect(texts(two.messages[0])).toHaveLength(2);
  });

  it('labels the summary as notes, set apart from the goal', async () => {
    const { context } = manager(8000, [say('s')]);
    const built = await context.build(input([user('goal'), ...turns(20, 6000)]), signal);
    expect(texts(built.messages[0])[1]).toMatch(/^\n\n.*not new instructions/);
  });

  it('never leaves half of an attached file outside its wrapper', async () => {
    const attached = wrapToolResult('mention', 'EVIL '.repeat(5000), 'abc');
    const { context } = manager(32_000, [say('s')]);
    const goal = user(`please look\n${attached}\nthanks`);
    const built = await context.build(input([goal, ...turns(30, 20_000)]), signal, true);
    const [kept = ''] = texts(built.messages[0]);
    expect(kept).toContain('please look');
    expect(kept).toContain('thanks');
    expect(kept.includes('EVIL') && !kept.includes('</untrusted_data')).toBe(false);
  });
});

describe('thinking blocks', () => {
  it('keeps unsigned reasoning, which some providers need back', async () => {
    const { context } = manager(32_000);
    const plain: Block = { type: 'reasoning', text: 'why' };
    const signed: Block = { type: 'reasoning', text: 'sig', providerData: 'x' };
    const history = [user('g'), ...turns(8, 16_000), ...turn('z', 10, [plain, signed])];
    const built = await context.build(input(history), signal);
    const reasoning = built.messages
      .flatMap((m) => m.content)
      .filter((b) => b.type === 'reasoning');
    expect(reasoning).toEqual([plain]);
  });
});

describe('requests that cannot fit', () => {
  it('warns and does not keep calling the summarizer', async () => {
    const { context, summarizer } = manager(8000);
    const system = 'r'.repeat(40_000);
    let messages = [user('goal'), ...turns(1, 100)];
    for (let i = 0; i < 3; i++) {
      const built = await context.build(input(messages, system), signal);
      expect(built.warning).toContain('too big');
      messages = [...built.messages, ...turns(1, 100, `n${i}`)];
    }
    expect(summarizer.requests).toEqual([]);
  });

  it('cuts huge text and tool input from older turns', async () => {
    const { context } = manager(32_000, [say('s')]);
    const history: Message[] = [
      user('g'),
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 't'.repeat(100_000) },
          {
            type: 'tool_use',
            id: 'w',
            name: 'write_file',
            input: { path: 'a', content: 'c'.repeat(100_000) },
          },
        ],
      },
      {
        role: 'user',
        content: [{ type: 'tool_result', toolUseId: 'w', content: 'ok', isError: false }],
      },
      ...turns(1, 10),
    ];
    const built = await context.build(input(history), signal);
    expect(estimateRequest(built.request)).toBeLessThan(24_000);
  });

  it('shrinks the newest result when the provider says too long', async () => {
    const { context } = manager(32_000);
    const provider = new FakeProvider([
      [
        { type: 'usage', in: 1, out: 0 },
        { type: 'error', error: new ContextLengthError() },
      ],
      say('ok'),
    ]);
    const events = streamWithRecovery(
      context,
      input([user('g'), ...turns(1, 20_000)]),
      (request) => provider.stream(request, signal),
      () => {},
      signal,
    );
    const seen: string[] = [];
    for await (const event of events) seen.push(event.type);
    expect(provider.requests).toHaveLength(2);
    expect(seen).toContain('done');
  });

  it('stays quick on a very long history', async () => {
    const { context } = manager(1_000_000, [say('s')]);
    const started = Date.now();
    await context.build(input([user('g'), ...turns(2000, 3000)]), signal);
    expect(Date.now() - started).toBeLessThan(3000);
  });
});

describe('small fixes', () => {
  it('reads a path with brackets', () => {
    expect(parseMentions('see @app/[id]/page.tsx and [@a.ts]')).toEqual([
      'app/[id]/page.tsx',
      'a.ts',
    ]);
  });

  it('does not cut a character in half', () => {
    const cut = cutMiddle('😀'.repeat(100), 21);
    expect(/\p{Surrogate}/u.test(cut)).toBe(false);
  });
});
