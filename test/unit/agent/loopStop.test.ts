// Problems found in review: what happens around Stop, and long conversations.
import { describe, expect, it } from 'vitest';
import { ContextManager } from '../../../src/core/agent/context';
import { ContextLengthError } from '../../../src/core/errors';
import type { TerminalPort } from '../../../src/core/ports';
import type { LLMProvider } from '../../../src/core/providers/types';
import type { Message } from '../../../src/core/types';
import { call, done, say, world } from './loopSetup';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const stopAfter = (ms: number) => {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
};

const resultText = (messages: readonly Message[]) =>
  messages
    .flatMap((m) => m.content)
    .flatMap((b) => (b.type === 'tool_result' ? [b.content] : []))
    .join('\n');

const deaf = (): LLMProvider => ({
  id: 'deaf',
  capabilities: () => world([]).provider.capabilities(),
  stream: () => ({
    [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => {}) }),
  }),
  testConnection: async () => ({ ok: true }),
});

describe('AgentSession and Stop', () => {
  it('waits for a write that was already happening and reports it truthfully', async () => {
    const w = world([[call('write_file', { path: 'a.txt', content: 'x' })]], {
      decisions: [{ approved: true }],
    });
    const rename = w.fs.rename.bind(w.fs);
    w.fs.rename = async (from, to) => {
      await wait(100);
      await rename(from, to);
    };

    expect(await w.run('go', stopAfter(30))).toMatchObject({ reason: 'aborted' });

    expect(await w.read('a.txt')).toBe('x');
    expect(resultText(w.session.messages)).toContain('Saved');
  });

  it('says so, and waits before the next run, when a command will not end', async () => {
    let finish = () => {};
    const terminal: TerminalPort = {
      run: () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({ exitCode: null, output: '', timedOut: false, aborted: true });
        }),
    };
    const w = world([[call('execute_command', { command: 'npm test' })], done()], {
      decisions: [{ approved: true }],
    });
    w.session.tools.terminal = terminal;
    w.session.tools.checkpoints = { snapshot: async () => ({ id: 'abc1234' }) };

    const started = Date.now();
    expect(await w.run('go', stopAfter(20))).toMatchObject({ reason: 'aborted' });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(resultText(w.session.messages)).toContain('may still be running');
    expect(w.of('checkpoint_created')).toHaveLength(1);

    const next = w.run('again');
    await wait(50);
    expect(w.provider.requests).toHaveLength(1);
    finish();
    expect(await next).toMatchObject({ status: 'completed' });
  });

  it('announces every call, even those it does not run', async () => {
    const w = world(
      [
        [
          call('write_file', { path: 'a', content: 'x' }),
          call('write_file', { path: 'b', content: 'y' }),
        ],
      ],
      { decisions: ['pending'] },
    );
    await w.run('go', stopAfter(20));
    expect(w.of('tool_requested')).toHaveLength(2);
    expect(w.of('tool_result')).toHaveLength(2);
    expect(w.events.at(-1)?.type).toBe('run_finished');
  });

  it('runs nothing after a refused completion', async () => {
    const w = world([
      [
        call('read_file', { path: 'missing' }),
        ...done(),
        call('write_file', { path: 'a', content: 'x' }),
      ],
      done(),
    ]);
    await w.run('go');
    expect(w.approval.requests).toEqual([]);
  });

  it('stops within a second when the provider ignores the signal', async () => {
    const w = world([], { options: { provider: deaf() } });
    const started = Date.now();
    await w.run('go', stopAfter(20));
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('keeps going when the screen throws while handling an event', async () => {
    const w = world([[call('list_files', { path: '.' })], done()], {
      options: {
        onEvent: () => {
          throw new Error('broken screen');
        },
      },
    });
    expect(await w.run('go')).toMatchObject({ status: 'completed' });
  });

  it('does not store a reply that holds only thinking', async () => {
    const w = world([[{ type: 'reasoning_done', text: 'hmm' }]], {
      options: { maxIterations: 1 },
    });
    await w.run('go');
    expect(w.session.messages.map((m) => m.role)).toEqual(['user']);
  });
});

describe('AgentSession and long conversations', () => {
  const look = () => [call('list_files', { path: '.' })];

  it('summarises and retries when the model says the request is too long', async () => {
    const w = world([
      look(),
      look(),
      [{ type: 'error', error: new ContextLengthError() }],
      [say('SUMMARY OF EARLIER WORK'), { type: 'usage', in: 7, out: 3 }],
      done(),
    ]);
    expect(await w.run('go')).toMatchObject({ status: 'completed' });
    expect(JSON.stringify(w.session.messages)).toContain('SUMMARY OF EARLIER WORK');
    expect(w.of('usage').map((e) => e.usage)).toContainEqual(
      expect.objectContaining({ in: 7, out: 3 }),
    );
  });

  it('leaves history alone when stopped while summarising', async () => {
    const base = world([
      look(),
      look(),
      [{ type: 'error', error: new ContextLengthError() }],
    ]);
    const late: LLMProvider = {
      ...deaf(),
      async *stream() {
        await wait(150);
        yield { type: 'text_delta', text: 'LATE SUMMARY' };
        yield { type: 'done', stopReason: 'end' };
      },
    };
    const stuck = world([], {
      options: {
        provider: base.provider,
        context: new ContextManager({
          caps: () => base.provider.capabilities(),
          summarizer: { provider: late, model: 'm' },
        }),
      },
    });
    expect(await stuck.run('go', stopAfter(50))).toMatchObject({ reason: 'aborted' });
    await wait(250);
    expect(stuck.session.messages).toHaveLength(5);
    expect(base.provider.requests).toHaveLength(3);
  });
});
