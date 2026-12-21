// Problems found in review: retries, spending and history.
import { describe, expect, it } from 'vitest';
import { ContextManager } from '../../../src/core/agent/context';
import { UsageMeter } from '../../../src/core/agent/usage';
import { ContextLengthError, ProviderError, StreamError } from '../../../src/core/errors';
import { FakeProvider, type FakeStep } from '../../../src/core/providers/fake';
import type { Message, StreamEvent } from '../../../src/core/types';
import { call, done, say, world } from './loopSetup';

const usage = (sent: number, out: number): StreamEvent => ({
  type: 'usage',
  in: sent,
  out,
});
const broke: FakeStep = { type: 'error', error: new StreamError() };
const options = { retryDelayMs: 0 };
const limit = (maxTokensPerRun: number) => ({
  ...options,
  budget: { maxTokensPerRun, maxCostUsdPerRun: 0 },
});

function expectPaired(messages: readonly Message[]) {
  const blocks = messages.flatMap((m) => m.content);
  const asked = blocks.flatMap((b) => (b.type === 'tool_use' ? [b.id] : []));
  const answered = blocks.flatMap((b) => (b.type === 'tool_result' ? [b.toolUseId] : []));
  expect(answered).toEqual(asked);
}

describe('retries and the budget', () => {
  it('does not ask again once the limit is reached', async () => {
    const w = world([[say('Half'), usage(200, 0), broke]], { options: limit(100) });
    expect(await w.run('go')).toEqual({ status: 'stopped', reason: 'budget' });
    expect(w.provider.requests).toHaveLength(1);
  });

  it('counts a long XML call that was cut off', async () => {
    const huge = `<write_file>\n<path>a</path>\n<content>${'x '.repeat(4000)}`;
    const cut: FakeStep[] = [say(huge), broke];
    const w = world([cut, cut, cut], {
      caps: { nativeTools: false },
      options: { ...limit(100_000), maxIterations: 1 },
    });
    await w.run('go');
    // Three tries of about 2000 tokens each.
    expect(w.session.usage.out).toBeGreaterThan(5000);
  });

  it('counts each try once', async () => {
    const w = world(
      [
        [say('Half'), usage(10, 1), broke],
        [...done(), usage(20, 2)],
      ],
      { options },
    );
    await w.run('go');
    expect(w.session.usage).toMatchObject({ in: 30, out: 3, estimated: false });
    expect(w.of('usage')).toHaveLength(2);
  });

  it('never runs a call from a cut-off reply, and runs the new one once', async () => {
    const write = (path: string) => call('write_file', { path, content: 'x' });
    const w = world([[say('a'), write('old'), broke], [write('new')], done()], {
      options,
      decisions: [{ approved: true }],
    });
    expect(await w.run('go')).toMatchObject({ status: 'completed' });
    expect(w.approval.requests).toMatchObject([{ path: 'new' }]);
    expectPaired(w.session.messages);
  });

  it('can be stopped while waiting to ask again', async () => {
    const w = world([[say('Half'), broke], done()], {
      options: { retryDelayMs: 20_000 },
    });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 30);
    expect(await w.run('go', controller.signal)).toMatchObject({ reason: 'aborted' });
    expect(w.provider.requests).toHaveLength(1);
    expect(w.session.messages.at(-1)).toMatchObject({ role: 'assistant' });
  });

  it('waits as long as a busy server asks, if that is reasonable', async () => {
    const busy = new ProviderError(503, '', (text) => text, { retryAfterMs: 60_000 });
    const w = world([[say('x'), { type: 'error', error: busy }]], { options });
    expect(await w.run('go')).toMatchObject({ status: 'failed' });
    expect(w.provider.requests).toHaveLength(1);
  });
});

describe('summary cost', () => {
  it("uses the summarising model's own price", async () => {
    const cheap = { inputPricePerM: 0, outputPricePerM: 0 };
    const dear = new FakeProvider([[say('SUMMARY'), usage(3, 0)]], {
      caps: { inputPricePerM: 1_000_000, outputPricePerM: 0 },
    });
    const look = () => [call('list_files', { path: '.' })];
    const main = new FakeProvider(
      [
        look(),
        [call('list_files', { path: 'b' })],
        [{ type: 'error', error: new ContextLengthError() }],
        done(),
      ],
      { caps: cheap },
    );
    const w = world([], {
      options: {
        provider: main,
        context: new ContextManager({
          caps: () => main.capabilities(),
          summarizer: { provider: dear, model: 'm' },
        }),
      },
    });
    await w.run('go');
    expect(w.session.usage.costUsd).toBe(3);
  });
});

describe('a model with no known price', () => {
  it('still applies after an unpriced summary', () => {
    const meter = new UsageMeter();
    const priced = { inputPricePerM: 1_000_000, outputPricePerM: 0 };
    meter.add({ in: 2, out: 0 }, priced);
    meter.add({ in: 5, out: 0 }, {});
    expect(meter.total.costUsd).toBeUndefined();
    expect(meter.overBudget({ maxTokensPerRun: 0, maxCostUsdPerRun: 1 })).toBeDefined();
  });
});

describe('after stopping', () => {
  it('leaves a valid history when stopped for repeating', async () => {
    const same = () => call('list_files', { path: '.' });
    const w = world([[same(), same(), same(), same()], done()]);
    expect(await w.run('go')).toMatchObject({ reason: 'loop' });
    expectPaired(w.session.messages);
    expect(await w.run('again')).toMatchObject({ status: 'completed' });
    expectPaired(w.session.messages);
  });

  it('tells a model whose reply hit the length limit', async () => {
    const w = world([[say('long'), { type: 'done', stopReason: 'max_tokens' }], done()]);
    await w.run('go');
    expect(JSON.stringify(w.provider.requests[1]?.messages)).toContain('too long');
  });
});
