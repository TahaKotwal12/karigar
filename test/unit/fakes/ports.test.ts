import { describe, expect, it } from 'vitest';
import { AbortedError } from '../../../src/core/errors';
import { FakeApproval } from '../../fakes/fakeApproval';
import { FakeClock } from '../../fakes/fakeClock';
import { FakeTerminal } from '../../fakes/fakeTerminal';
import { InMemorySecrets } from '../../fakes/inMemorySecrets';

describe('FakeTerminal', () => {
  it('returns scripted results in order and records requests', async () => {
    const terminal = new FakeTerminal([{ output: 'one' }, { exitCode: 1 }]);
    const chunks: string[] = [];
    const request = { command: 'npm test', cwd: '/w', timeoutMs: 10, env: {} };

    const first = await terminal.run({ ...request, onOutput: (c) => chunks.push(c) });
    const second = await terminal.run(request);

    expect(first).toEqual({
      exitCode: 0,
      output: 'one',
      timedOut: false,
      aborted: false,
    });
    expect(second.exitCode).toBe(1);
    expect(chunks).toEqual(['one']);
    expect(terminal.requests).toHaveLength(2);
  });

  it('fails loudly when the script runs out', async () => {
    const run = new FakeTerminal([]).run({
      command: 'x',
      cwd: '/',
      timeoutMs: 1,
      env: {},
    });

    await expect(run).rejects.toThrow('no scripted result');
  });

  it('reports aborted when the signal is already aborted', async () => {
    const terminal = new FakeTerminal([{ output: 'never' }]);

    const result = await terminal.run({
      command: 'x',
      cwd: '/',
      timeoutMs: 1,
      env: {},
      signal: AbortSignal.abort(),
    });

    expect(result).toMatchObject({ aborted: true, exitCode: null, output: '' });
  });
});

describe('FakeApproval', () => {
  it('answers with scripted decisions and records requests', async () => {
    const approval = new FakeApproval([{ approved: false, reason: 'no' }]);
    const request = { kind: 'exec', command: 'ls', cwd: '/w', reason: 'ask' } as const;

    expect(await approval.request(request)).toEqual({ approved: false, reason: 'no' });
    expect(approval.requests).toEqual([request]);
    await expect(approval.request(request)).rejects.toThrow('no scripted decision');
  });

  it('rejects with AbortedError when aborted', async () => {
    const approval = new FakeApproval([{ approved: true }]);
    const request = { kind: 'read', path: '.env', reason: 'secret' } as const;

    await expect(approval.request(request, AbortSignal.abort())).rejects.toBeInstanceOf(
      AbortedError,
    );
  });
});

describe('FakeClock', () => {
  it('finishes sleeps only when time is advanced far enough', async () => {
    const clock = new FakeClock(100);
    let done = false;
    const sleep = clock.sleep(50).then(() => (done = true));

    clock.advance(49);
    await Promise.resolve();
    expect(done).toBe(false);
    clock.advance(1);
    await sleep;

    expect(clock.now()).toBe(150);
  });

  it('rejects the sleep when aborted before or during', async () => {
    const clock = new FakeClock();
    const controller = new AbortController();
    const sleeping = clock.sleep(10, controller.signal);
    controller.abort();

    await expect(sleeping).rejects.toBeInstanceOf(AbortedError);
    await expect(clock.sleep(10, controller.signal)).rejects.toBeInstanceOf(AbortedError);
  });
});

describe('InMemorySecrets', () => {
  it('stores, reads and deletes a secret', async () => {
    const secrets = new InMemorySecrets();

    await secrets.store('k', 'v');
    expect(await secrets.get('k')).toBe('v');
    await secrets.delete('k');

    expect(await secrets.get('k')).toBeUndefined();
  });
});

describe('fakes with a pending answer', () => {
  it('keeps a command running until it is aborted', async () => {
    const controller = new AbortController();
    const running = new FakeTerminal(['pending']).run({
      command: 'x',
      cwd: '/',
      timeoutMs: 1,
      env: {},
      signal: controller.signal,
    });
    controller.abort();

    expect(await running).toMatchObject({ aborted: true, exitCode: null });
  });

  it('keeps an approval waiting until it is aborted', async () => {
    const controller = new AbortController();
    const waiting = new FakeApproval(['pending']).request(
      { kind: 'delete', paths: ['a'], reason: 'restore' },
      controller.signal,
    );
    controller.abort();

    await expect(waiting).rejects.toBeInstanceOf(AbortedError);
  });
});
