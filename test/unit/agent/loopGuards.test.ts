import { describe, expect, it } from 'vitest';
import { AuthError, StreamError } from '../../../src/core/errors';
import type { StreamEvent } from '../../../src/core/types';
import { call, done, say, world } from './loopSetup';

const usage = (sent: number, out: number): StreamEvent => ({
  type: 'usage',
  in: sent,
  out,
});
const list = (path = '.') => call('list_files', { path });
const priced = { inputPricePerM: 1_000_000, outputPricePerM: 2_000_000 };
const budget = (maxTokensPerRun: number, maxCostUsdPerRun = 0) => ({
  budget: { maxTokensPerRun, maxCostUsdPerRun },
  retryDelayMs: 0,
});

describe('loop detection', () => {
  it('stops at the third identical call in a row, without running it', async () => {
    const write = () => call('write_file', { path: 'a', content: 'x' });
    const w = world([[write()], [write()], [write()]], {
      decisions: [{ approved: false }, { approved: false }],
    });
    expect(await w.run('go')).toEqual({ status: 'stopped', reason: 'loop' });
    expect(w.approval.requests).toHaveLength(2);
    expect(w.of('tool_result')[2]).toMatchObject({ isError: true });
    expect(w.of('warning')[0]?.message).toContain('3 times');
  });

  it('sees through a different order of the same arguments', async () => {
    const w = world([
      [call('search_files', { pattern: 'a', path: '.' })],
      [call('search_files', { path: '.', pattern: 'a' })],
      [call('search_files', { pattern: 'a', path: '.' })],
    ]);
    expect(await w.run('go')).toMatchObject({ reason: 'loop' });
  });

  it('does not count calls that have something else between them', async () => {
    const w = world([[list()], [list()], [list('b')], [list()], [list()], done()]);
    expect(await w.run('go')).toMatchObject({ status: 'completed' });
  });

  it('starts counting again when the user sends a message', async () => {
    const w = world([[list()], [list()], [list()], done()], {
      options: { maxIterations: 2 },
    });
    await w.run('go');
    expect(await w.run('carry on')).toMatchObject({ status: 'completed' });
  });
});

describe('nudges', () => {
  it('reminds the model to use a tool and carries on', async () => {
    const w = world([[say('I think so.')], done()]);
    expect(await w.run('go')).toMatchObject({ status: 'completed' });
    const last = w.provider.requests[1]?.messages.at(-1);
    expect(last?.role).toBe('user');
    expect(JSON.stringify(last)).toContain('attempt_completion');
  });

  it('gives up after two reminders', async () => {
    const w = world([[say('a')], [say('b')], [say('c')]]);
    expect(await w.run('go')).toEqual({ status: 'stopped', reason: 'no_tool' });
    expect(w.provider.requests).toHaveLength(3);
  });

  it('allows two more reminders after a tool is used', async () => {
    const w = world([[say('a')], [say('b')], [list()], [say('c')], [say('d')], done()]);
    expect(await w.run('go')).toMatchObject({ status: 'completed' });
  });
});

describe('malformed tool calls', () => {
  const broken = () => [say('<read_file>\n<path>a.ts')];
  const good = () => [
    say('<attempt_completion>\n<summary>ok</summary>\n</attempt_completion>'),
  ];
  const xml = { caps: { nativeTools: false } };

  it('tells the model what was wrong and lets it try again', async () => {
    const w = world([broken(), good()], xml);
    expect(await w.run('go')).toMatchObject({ status: 'completed' });
    expect(JSON.stringify(w.provider.requests[1]?.messages)).toMatch(/closing|closed/i);
    expect(w.of('warning')[0]?.message).toContain('not shown');
  });

  it('stops after three broken calls in a row', async () => {
    const w = world([broken(), broken(), broken()], xml);
    expect(await w.run('go')).toEqual({ status: 'stopped', reason: 'loop' });
  });
});

describe('usage and budget', () => {
  it('adds up tokens and cost', async () => {
    const w = world(
      [
        [list(), usage(10, 5)],
        [...done(), usage(20, 1)],
      ],
      {
        caps: priced,
      },
    );
    await w.run('go');
    expect(w.session.usage).toMatchObject({
      in: 30,
      out: 6,
      costUsd: 42,
      estimated: false,
    });
  });

  it('estimates when the provider reports nothing, and says so', async () => {
    const w = world([[say('hello there'), ...done()]]);
    await w.run('go');
    expect(w.session.usage.estimated).toBe(true);
    expect(w.session.usage.in).toBeGreaterThan(0);
    expect(w.session.usage.out).toBeGreaterThan(0);
    expect(w.of('usage')[0]?.usage.estimated).toBe(true);
    expect(w.session.usage.costUsd).toBeUndefined();
  });

  it('stops before the next request once the token limit is reached', async () => {
    const w = world([[list(), usage(90, 20)]], { options: budget(100) });
    expect(await w.run('go')).toEqual({ status: 'stopped', reason: 'budget' });
    expect(w.provider.requests).toHaveLength(1);
    expect(w.of('warning')[0]?.message).toContain('limit');
  });

  it('stops at the money limit', async () => {
    const w = world([[list(), usage(2, 0)]], { caps: priced, options: budget(0, 1) });
    expect(await w.run('go')).toMatchObject({ reason: 'budget' });
  });

  it('still finishes when the last reply goes over', async () => {
    const w = world([[...done(), usage(500, 5)]], { options: budget(100) });
    expect(await w.run('go')).toMatchObject({ status: 'completed' });
  });

  it('keeps counting across a question', async () => {
    const ask = call('ask_followup_question', { question: '?' });
    const w = world([[ask, usage(200, 0)]], { options: budget(100) });
    await w.run('go');
    expect(await w.run('yes')).toMatchObject({ reason: 'budget' });
  });

  it('gives a new message a fresh limit', async () => {
    const w = world([[...done(), usage(200, 0)], done()], { options: budget(100) });
    await w.run('go');
    expect(await w.run('more')).toMatchObject({ status: 'completed' });
  });

  it('warns once when the price is unknown and a money limit is set', async () => {
    const w = world([[list()], done()], { options: budget(0, 1) });
    await w.run('go');
    const warnings = w.of('warning').filter((e) => e.message.includes('price'));
    expect(warnings).toHaveLength(1);
  });
});

describe('cut-off replies', () => {
  const cut = (): [StreamEvent, { type: 'error'; error: StreamError }] => [
    say('Half'),
    { type: 'error', error: new StreamError() },
  ];
  const options = { retryDelayMs: 0 };

  it('asks again and keeps only the complete reply', async () => {
    const w = world([cut(), [say('Whole'), ...done()]], { options });
    expect(await w.run('go')).toMatchObject({ status: 'completed' });
    expect(JSON.stringify(w.session.messages)).not.toContain('Half');
    expect(w.of('warning')[0]?.message).toContain('again');
    // The screen is told to remove the half reply.
    expect(w.of('message_discarded')).toHaveLength(1);
  });

  it('gives up after two more tries', async () => {
    const w = world([cut(), cut(), cut()], { options });
    expect(await w.run('go')).toMatchObject({ status: 'failed' });
    expect(w.provider.requests).toHaveLength(3);
  });

  it('does not retry what cannot succeed', async () => {
    const w = world([[say('x'), { type: 'error', error: new AuthError() }]], { options });
    expect(await w.run('go')).toMatchObject({ status: 'failed' });
    expect(w.provider.requests).toHaveLength(1);
  });

  it('leaves a failure before any reply to the provider, which already retried', async () => {
    const w = world([[{ type: 'error', error: new StreamError() }]], { options });
    await w.run('go');
    expect(w.provider.requests).toHaveLength(1);
  });
});
