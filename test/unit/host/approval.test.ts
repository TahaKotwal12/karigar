import { describe, expect, it, vi } from 'vitest';
import { ContextManager } from '../../../src/core/agent/context';
import { AgentSession } from '../../../src/core/agent/loop';
import { AbortedError } from '../../../src/core/errors';
import type { ApprovalRequest, DiffViewerPort } from '../../../src/core/ports';
import { FakeProvider } from '../../../src/core/providers/fake';
import { createToolRegistry } from '../../../src/core/tools';
import type { AgentEvent } from '../../../src/core/types';
import { ChatApproval, type AutoSettings } from '../../../src/host/approval';
import { FakeTerminal } from '../../fakes/fakeTerminal';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';
import { call, done } from '../agent/loopSetup';

const write = (extra: Partial<ApprovalRequest> = {}): ApprovalRequest =>
  ({
    kind: 'write',
    path: 'a.ts',
    before: 'old\n',
    after: 'new\n',
    diff: '--- a.ts\n+++ a.ts\n@@\n-old\n+new\n',
    ...extra,
  }) as ApprovalRequest;
const exec = (command: string): ApprovalRequest => ({
  kind: 'exec',
  command,
  cwd: '.',
  reason: 'because',
});

function setup(auto: Partial<AutoSettings> = {}) {
  const events: AgentEvent[] = [];
  const shown: string[] = [];
  const viewer: DiffViewerPort = {
    show: async (id, doc) => void shown.push(`${doc.path}:${doc.before}>${doc.after}`),
    forget: () => {},
  };
  const settings = { writes: false, safeCommands: false, ...auto };
  const approval = new ChatApproval({
    settings: () => settings,
    emit: (event) => events.push(event),
    viewer,
  });
  const cards = () =>
    events.flatMap((e) => (e.type === 'approval_requested' ? [e.approval] : []));
  const settled = () => events.flatMap((e) => (e.type === 'approval_settled' ? [e] : []));
  return { approval, events, cards, settled, shown, settings };
}

describe('ChatApproval decisions', () => {
  it('keeps Windows line endings when the text was edited in the card', async () => {
    const { approval, cards } = setup();
    const pending = approval.request(
      write({ before: 'a\r\n', after: 'one\r\ntwo\r\n' } as Partial<ApprovalRequest>),
    );

    // A text box gives back plain line breaks.
    approval.decide(cards()[0]?.id ?? '', { approved: true, edited: 'one\ntwo!\n' });

    expect(await pending).toEqual({
      approved: true,
      editedContent: 'one\r\ntwo!\r\n',
    });
  });

  it('counts an untouched edit box as no change', async () => {
    const { approval, cards } = setup();
    const pending = approval.request(
      write({ after: 'one\r\n' } as Partial<ApprovalRequest>),
    );

    approval.decide(cards()[0]?.id ?? '', { approved: true, edited: 'one\n' });

    expect(await pending).toEqual({ approved: true });
  });

  it('waits for the user, then approves', async () => {
    const { approval, cards } = setup();
    const pending = approval.request(write());

    expect(cards()).toHaveLength(1);
    expect(cards()[0]).toMatchObject({
      what: 'write',
      path: 'a.ts',
      added: 1,
      removed: 1,
    });
    approval.decide(cards()[0]?.id ?? '', { approved: true });

    expect(await pending).toEqual({ approved: true });
  });

  it('rejects with the reason the user typed', async () => {
    const { approval, cards, settled } = setup();
    const pending = approval.request(exec('npm publish'));

    approval.decide(cards()[0]?.id ?? '', { approved: false, reason: 'not now' });

    expect(await pending).toEqual({ approved: false, reason: 'not now' });
    expect(settled()[0]).toMatchObject({ outcome: 'rejected', note: 'not now' });
  });

  it('returns the edited text, only for writes', async () => {
    const { approval, cards } = setup();
    const edited = approval.request(write());
    approval.decide(cards()[0]?.id ?? '', { approved: true, edited: 'mine\n' });
    expect(await edited).toEqual({ approved: true, editedContent: 'mine\n' });

    const command = approval.request(exec('npm publish'));
    approval.decide(cards()[1]?.id ?? '', { approved: true, edited: 'rm -rf /' });
    expect(await command).toEqual({ approved: true });
  });

  it('shows the exact command and the policy reason', () => {
    const { approval, cards } = setup();
    void approval.request(exec('npm publish')).catch(() => {});

    expect(cards()[0]).toMatchObject({
      what: 'exec',
      command: 'npm publish',
      reason: 'because',
      risk: 'exec-other',
    });
    expect(cards()[0]?.always).toBeUndefined();
  });

  it('ignores a second answer and an unknown id', async () => {
    const { approval, cards } = setup();
    const pending = approval.request(write());
    const id = cards()[0]?.id ?? '';
    approval.decide('nope', { approved: true });
    approval.decide(id, { approved: false });
    approval.decide(id, { approved: true });

    expect(await pending).toEqual({ approved: false });
    expect(approval.summary().counts).toEqual({ approved: 0, rejected: 1, auto: 0 });
  });

  it('throws AbortedError only when the signal aborts', async () => {
    const { approval, settled } = setup();
    const controller = new AbortController();
    const pending = approval.request(write(), controller.signal);

    controller.abort();

    await expect(pending).rejects.toBeInstanceOf(AbortedError);
    expect(settled()[0]).toMatchObject({ outcome: 'cancelled' });
    await expect(approval.request(write(), AbortSignal.abort())).rejects.toBeInstanceOf(
      AbortedError,
    );
  });

  it('refuses, without throwing, when the chat is closed', async () => {
    const { approval } = setup();
    const pending = approval.request(write());

    approval.dispose();

    expect(await pending).toMatchObject({ approved: false });
  });

  it('opens the native diff only when asked', async () => {
    const { approval, cards, shown } = setup();
    void approval.request(write());
    expect(shown).toEqual([]);

    await approval.viewDiff(cards()[0]?.id ?? '');

    expect(shown).toEqual(['a.ts:old\n>new\n']);
  });
});

describe('ChatApproval auto-approve rules', () => {
  it('asks for writes by default', () => {
    const { approval, cards } = setup();
    void approval.request(write()).catch(() => {});
    expect(cards()).toHaveLength(1);
  });

  it('approves a write by itself when the setting is on, and counts it', async () => {
    const { approval, cards } = setup({ writes: true });

    expect(await approval.request(write())).toEqual({ approved: true });

    expect(cards()).toEqual([]);
    expect(approval.summary()).toMatchObject({
      auto: ['file changes'],
      counts: { auto: 1 },
    });
  });

  it('never approves a sensitive write by itself, whatever is on', async () => {
    const { approval, cards } = setup({ writes: true });
    approval.decide('x', { approved: true, always: true });
    const pending = approval.request(write({ sensitive: true }));

    expect(cards()).toHaveLength(1);
    expect(cards()[0]?.always).toBeUndefined();
    approval.decide(cards()[0]?.id ?? '', { approved: true, always: true });
    await pending;
    void approval.request(write({ sensitive: true })).catch(() => {});
    expect(cards()).toHaveLength(2);
  });

  it('never approves other commands, deletes or secret reads by itself', () => {
    const { approval, cards } = setup({ writes: true, safeCommands: true });
    void approval.request(exec('npm publish')).catch(() => {});
    void approval.request({ kind: 'delete', paths: ['a'], reason: '' }).catch(() => {});
    void approval.request({ kind: 'read', path: '.env', reason: '' }).catch(() => {});
    expect(cards().map((c) => c.what)).toEqual(['exec', 'delete', 'read']);
  });

  it('allows file changes for the rest of the chat after "always"', async () => {
    const { approval, cards } = setup();
    const first = approval.request(write());
    expect(cards()[0]?.always).toContain('file changes');
    approval.decide(cards()[0]?.id ?? '', { approved: true, always: true });
    await first;

    expect(await approval.request(write({ path: 'b.ts' }))).toEqual({ approved: true });
    expect(cards()).toHaveLength(1);
    expect(approval.summary().auto).toEqual(['file changes']);
  });

  it('turns safe commands on for the chat after "always" on a safe command', async () => {
    const { approval, cards } = setup();
    expect(approval.autoApproveSafeCommands()).toBe(false);
    const pending = approval.request(exec('git status'));
    expect(cards()[0]).toMatchObject({ risk: 'exec-safe' });
    expect(cards()[0]?.always).toContain('safe commands');

    approval.decide(cards()[0]?.id ?? '', { approved: true, always: true });
    await pending;

    expect(approval.autoApproveSafeCommands()).toBe(true);
    expect(approval.summary().auto).toEqual(['safe commands']);
  });

  it('follows the settings as they change', () => {
    const { approval, settings } = setup();
    expect(approval.summary().auto).toEqual([]);
    settings.safeCommands = true;
    expect(approval.autoApproveSafeCommands()).toBe(true);
    expect(approval.summary().auto).toEqual(['safe commands']);
  });

  it('counts approvals, rejections and commands that ran by themselves', async () => {
    const { approval, cards } = setup();
    const a = approval.request(write());
    approval.decide(cards()[0]?.id ?? '', { approved: true });
    await a;
    const b = approval.request(write());
    approval.decide(cards()[1]?.id ?? '', { approved: false });
    await b;
    approval.noteAutoRun();

    expect(approval.summary().counts).toEqual({ approved: 1, rejected: 1, auto: 1 });
  });
});

describe('ChatApproval with the agent', () => {
  function run(
    turns: ConstructorParameters<typeof FakeProvider>[0],
    auto: Partial<AutoSettings> = {},
    signal: AbortSignal = new AbortController().signal,
    files: Record<string, string> = { '/ws/a.txt': 'old\n' },
  ) {
    const fs = new InMemoryFileSystem(files);
    void fs.createDirectory('/ws');
    const provider = new FakeProvider(turns);
    const { approval, cards, settled } = setup(auto);
    const terminal = new FakeTerminal([
      { exitCode: 0, output: 'ok' },
      { exitCode: 0, output: 'ok' },
    ]);
    const session = new AgentSession({
      provider,
      model: 'fake-model',
      context: new ContextManager({
        caps: () => provider.capabilities(),
        summarizer: { provider, model: 'fake-model' },
      }),
      registry: createToolRegistry(),
      tools: {
        fs,
        root: '/ws',
        approval,
        terminal,
        platform: 'linux',
        onAutoRun: () => approval.noteAutoRun(),
        commands: {
          get autoApproveSafe() {
            return approval.autoApproveSafeCommands();
          },
          timeoutSec: 30,
        },
      },
      onEvent: () => {},
    });
    const result = session.run('go', signal);
    return { approval, cards, settled, provider, fs, terminal, result };
  }
  const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
  const toolText = (provider: FakeProvider) =>
    JSON.stringify(provider.requests.at(-1)?.messages ?? []);

  it('tells the model why the user said no, and writes nothing', async () => {
    const write = call('write_file', { path: 'a.txt', content: 'new\n' });
    const { approval, cards, provider, fs, result } = run([[write], done()]);
    await tick();

    approval.decide(cards()[0]?.id ?? '', { approved: false, reason: 'use tabs' });
    await result;

    expect(toolText(provider)).toContain('use tabs');
    expect(new TextDecoder().decode(await fs.readFile('/ws/a.txt'))).toBe('old\n');
  });

  it('saves the edited text, and only after approval', async () => {
    const write = call('write_file', { path: 'a.txt', content: 'new\n' });
    const { approval, cards, fs, result } = run([[write], done()]);
    await tick();
    expect(new TextDecoder().decode(await fs.readFile('/ws/a.txt'))).toBe('old\n');

    approval.decide(cards()[0]?.id ?? '', { approved: true, edited: 'mine\n' });
    await result;

    expect(new TextDecoder().decode(await fs.readFile('/ws/a.txt'))).toBe('mine\n');
  });

  it('runs a command only after approval', async () => {
    const command = call('execute_command', { command: 'npm publish' });
    const { approval, cards, terminal, result } = run([[command], done()]);
    await tick();
    expect(terminal.requests).toHaveLength(0);

    approval.decide(cards()[0]?.id ?? '', { approved: true });
    await result;

    expect(terminal.requests).toHaveLength(1);
  });

  it('runs a safe command by itself when allowed, and counts it', async () => {
    const status = call('execute_command', { command: 'git status' });
    const { approval, cards, terminal, result } = run([[status], done()], {
      safeCommands: true,
    });

    await result;

    expect(cards()).toEqual([]);
    expect(terminal.requests).toHaveLength(1);
    expect(approval.summary().counts.auto).toBe(1);
  });

  it('runs the next safe command by itself after "always" on the first', async () => {
    const first = call('execute_command', { command: 'git status' });
    const second = call('execute_command', { command: 'ls' });
    const { approval, cards, terminal, result } = run([[first], [second], done()]);
    await tick();
    approval.decide(cards()[0]?.id ?? '', { approved: true, always: true });

    await result;

    expect(cards()).toHaveLength(1);
    expect(terminal.requests).toHaveLength(2);
  });

  it('asks again for a command that is not safe, even after "always"', async () => {
    const first = call('execute_command', { command: 'git status' });
    const second = call('execute_command', { command: 'npm publish' });
    const { approval, cards, terminal, result } = run([[first], [second], done()]);
    await tick();
    approval.decide(cards()[0]?.id ?? '', { approved: true, always: true });
    await tick();
    await tick();

    expect(cards()).toHaveLength(2);
    expect(terminal.requests).toHaveLength(1);
    approval.decide(cards()[1]?.id ?? '', { approved: false });
    await result;
  });

  it('cancels the card and writes nothing when the run is stopped', async () => {
    const write = call('write_file', { path: 'a.txt', content: 'new\n' });
    const stop = new AbortController();
    const { cards, settled, fs, result } = run([[write], done()], {}, stop.signal);
    await tick();
    expect(cards()).toHaveLength(1);

    stop.abort();

    expect(await result).toMatchObject({ status: 'stopped' });
    expect(settled()[0]).toMatchObject({ outcome: 'cancelled' });
    expect(new TextDecoder().decode(await fs.readFile('/ws/a.txt'))).toBe('old\n');
  });

  it('still asks for a file that changes what runs, with auto file changes on', async () => {
    const write = call('write_file', { path: 'package.json', content: '{}\n' });
    const files = { '/ws/package.json': '{"a":1}\n' };
    const { approval, cards, fs, result } = run(
      [[write], done()],
      { writes: true },
      new AbortController().signal,
      files,
    );
    await tick();

    expect(cards()).toHaveLength(1);
    expect(cards()[0]).toMatchObject({ sensitive: true });
    expect(cards()[0]?.always).toBeUndefined();
    expect(new TextDecoder().decode(await fs.readFile('/ws/package.json'))).toBe(
      '{"a":1}\n',
    );
    approval.decide(cards()[0]?.id ?? '', { approved: false });
    await result;
  });

  it('answers no, without a card, once it is closed', async () => {
    const { approval, cards } = setup();
    approval.dispose();

    expect(await approval.request(write())).toMatchObject({ approved: false });
    expect(cards()).toEqual([]);
  });

  it('stops waiting when the run is stopped', async () => {
    const write = call('write_file', { path: 'a.txt', content: 'new\n' });
    const { approval, cards, result } = run([[write], done()]);
    await tick();
    expect(cards()).toHaveLength(1);

    approval.dispose();

    expect(await result).toBeDefined();
  });
});

describe('ChatApproval impact', () => {
  const impact = { items: [] as never[], note: 'seen' };
  const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

  it('puts what the change touches on the card', async () => {
    const { approval, cards } = setup();
    void approval.request(
      write({ impact: async () => impact } as Partial<ApprovalRequest>),
    );
    await tick();
    expect(cards()[0]?.impact).toEqual(impact);
  });

  it('does not look when the change is approved without a card', async () => {
    const { approval, cards } = setup({ writes: true });
    let looked = false;
    const request = write({
      impact: async () => ((looked = true), impact),
    } as Partial<ApprovalRequest>);
    expect(await approval.request(request)).toEqual({ approved: true });
    expect(looked).toBe(false);
    expect(cards()).toEqual([]);
  });

  it('still asks when the look fails', async () => {
    const { approval, cards } = setup();
    void approval.request(
      write({
        impact: async () => {
          throw new Error('boom');
        },
      } as Partial<ApprovalRequest>),
    );
    await tick();
    expect(cards()).toHaveLength(1);
    expect(cards()[0]?.impact).toBeUndefined();
  });
});

describe('ChatApproval impact that never comes', () => {
  const hang = { impact: () => new Promise(() => {}) } as Partial<ApprovalRequest>;

  it('shows the card without it after a few seconds', async () => {
    vi.useFakeTimers();
    try {
      const { approval, cards } = setup();
      void approval.request(write(hang));
      await vi.advanceTimersByTimeAsync(5000);
      expect(cards()).toEqual([]);
      await vi.advanceTimersByTimeAsync(1500);
      expect(cards()).toHaveLength(1);
      expect(cards()[0]?.impact).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets Stop end the wait at once', async () => {
    const { approval, cards } = setup();
    const stop = new AbortController();
    const pending = approval.request(write(hang), stop.signal);
    stop.abort();
    await expect(pending).rejects.toBeInstanceOf(AbortedError);
    expect(cards()).toEqual([]);
  });
});
