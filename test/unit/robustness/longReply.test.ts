import { describe, expect, it } from 'vitest';
import { condense } from '../../../src/core/agent/condense';
import { FakeProvider } from '../../../src/core/providers/fake';
import type { Message } from '../../../src/core/types';
import { call, done, say, world } from '../agent/loopSetup';

const MILLION = 'word '.repeat(200_000);
const five = <T>(event: T): T[] => Array.from({ length: 5 }, () => event);

describe('an extremely long model reply', () => {
  it('is cut off, told to the user, and not asked for again', async () => {
    const w = world([five(say(MILLION))], { options: { retryDelayMs: 0 } });

    const outcome = await w.run('go');

    expect(outcome).toMatchObject({ status: 'failed' });
    expect(JSON.stringify(outcome)).toContain('too long');
    expect(w.provider.requests).toHaveLength(1);
    // Millions of letters must not be kept and sent back with the next message.
    expect(JSON.stringify(w.session.messages).length).toBeLessThan(10_000);
  });

  it.each([
    ['thinking', 'auto', five({ type: 'reasoning_delta' as const, text: MILLION })],
    ['a tool call', 'auto', [call('write_file', { content: MILLION.repeat(5) })]],
    ['XML tool mode', 'xml', five(say(MILLION))],
  ] as const)('is also cut off when it is %s', async (_what, toolStrategy, turn) => {
    const w = world([[...turn]], { options: { toolStrategy } });

    const outcome = await w.run('go');

    expect(outcome).toMatchObject({ status: 'failed' });
    expect(JSON.stringify(outcome)).toContain('too long');
  });

  it('does not let a runaway summary into the history', async () => {
    const provider = new FakeProvider([five(say(MILLION))]);
    const history: Message[] = [
      { role: 'user', content: [{ type: 'text', text: 'goal' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'working' }] },
      { role: 'user', content: [{ type: 'text', text: 'next' }] },
    ];

    const result = await condense(
      { provider, model: 'm' },
      history,
      2,
      new AbortController().signal,
    );

    expect(JSON.stringify(result.messages).length).toBeLessThan(50_000);
    expect(result.warning).toBeUndefined();
  });

  it('leaves a merely long reply alone', async () => {
    const w = world([[say(MILLION), ...done()]]);

    expect(await w.run('go')).toMatchObject({ status: 'completed' });
  });
});
