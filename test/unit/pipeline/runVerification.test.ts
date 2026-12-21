import { describe, expect, it } from 'vitest';
import type { ApprovalDecision, TerminalResult } from '../../../src/core/ports';
import { runVerification, type VerifyContext } from '../../../src/core/pipeline/verify';
import type { Task } from '../../../src/core/pipeline/types';
import type { ToolContext } from '../../../src/core/tools/types';
import { FakeTerminal } from '../../fakes/fakeTerminal';
import { setup } from '../tools/setup';

const yes: ApprovalDecision = { approved: true };
const task: Task = {
  id: 't1',
  title: 'Add login',
  description: '',
  doneWhen: ['works'],
  filesHint: [],
  status: 'verifying',
  attempts: 1,
};

function make(
  results: Partial<TerminalResult>[],
  decisions: ApprovalDecision[] = [yes],
  extra: Partial<VerifyContext> = {},
) {
  const base = setup({ 'a.txt': 'x' }, decisions);
  const terminal = new FakeTerminal(results);
  const tools: ToolContext = {
    ...base.context,
    terminal,
    env: { PATH: '/bin' },
    commands: { autoApproveSafe: false, timeoutSec: 120 },
    session: { sensitiveWritten: false },
  };
  const run = (overrides: Partial<VerifyContext> = {}) =>
    runVerification(task, {
      registry: base.registry,
      tools,
      command: 'npm test',
      ...extra,
      ...overrides,
    });
  return { ...base, terminal, run };
}

describe('runVerification: output formats', () => {
  it.each([
    ['vitest', 'Tests  1 failed | 4 passed (5)', 1, { passed: 4, failed: 1, total: 5 }],
    ['jest', 'Tests:       2 passed, 2 total', 0, { passed: 2, failed: 0, total: 2 }],
    [
      'pytest',
      '=== 1 failed, 2 passed in 0.1s ===',
      1,
      { passed: 2, failed: 1, total: 3 },
    ],
    [
      'go test',
      '--- PASS: TestA (0s)\n--- FAIL: TestB (0s)\nFAIL',
      1,
      { passed: 1, failed: 1 },
    ],
    [
      'cargo',
      'test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured',
      0,
      { passed: 3 },
    ],
  ])('reads %s output', async (_name, output, exitCode, counts) => {
    const { run } = make([{ output, exitCode }]);
    const result = await run();
    expect(result.status).toBe(exitCode === 0 ? 'passed' : 'failed');
    expect(result.exitCode).toBe(exitCode);
    expect(result.counts).toMatchObject(counts);
    expect(result.output).toContain(output.split('\n')[0] ?? '');
  });

  it('still works when the output has no numbers', async () => {
    const { run } = make([{ output: 'all good', exitCode: 0 }]);
    const result = await run();
    expect(result).toMatchObject({ status: 'passed' });
    expect(result.counts).toBeUndefined();
  });
});

describe('runVerification: the exit code decides', () => {
  it('passes on exit 0 even when the output talks about failures, and says so', async () => {
    const { run } = make([{ output: 'Tests  2 failed | 1 passed (3)', exitCode: 0 }]);
    const result = await run();
    expect(result.status).toBe('passed');
    expect(result.warnings.map((w) => w.message).join(' ')).toContain(
      'exit code was trusted',
    );
  });

  it('fails on a non-zero exit even when the output says everything passed', async () => {
    const { run } = make([{ output: 'Tests  3 passed (3)', exitCode: 1 }]);
    expect((await run()).status).toBe('failed');
  });

  it('fails when the program was killed (no exit code)', async () => {
    const { run } = make([{ output: 'Tests  3 passed (3)', exitCode: null }]);
    const result = await run();
    expect(result.status).toBe('failed');
    expect(result.exitCode).toBeNull();
  });

  it('reports a timeout as its own status, whatever the output said', async () => {
    const { run } = make([
      { output: 'Tests  3 passed (3)', exitCode: 0, timedOut: true },
    ]);
    const result = await run();
    expect(result.status).toBe('timed_out');
    expect(result.summary).toContain('too long');
  });

  it('warns about skipped tests and about a run with no tests', async () => {
    const skipped = make([{ output: 'Tests  3 passed | 2 skipped (5)', exitCode: 0 }]);
    expect((await skipped.run()).warnings).toEqual([
      { kind: 'skipped', message: '2 tests were skipped.', taskId: 't1' },
    ]);
    const none = make([
      { output: '=== 0 passed in 0.1s ===\nTests  0 passed (0)', exitCode: 0 },
    ]);
    expect((await none.run()).warnings.map((w) => w.message).join(' ')).toContain(
      'no tests',
    );
  });
});

describe('runVerification: baseline', () => {
  it('expects failing tests', async () => {
    const { run } = make([{ output: 'Tests  2 failed (2)', exitCode: 1 }]);
    const result = await run({ mode: 'baseline' });
    expect(result).toMatchObject({
      mode: 'baseline',
      baseline: 'failing',
      status: 'failed',
    });
    expect(result.summary).toContain('as expected');
  });

  it('flags tests that already pass', async () => {
    const { run } = make([{ output: 'Tests  2 passed (2)', exitCode: 0 }]);
    const result = await run({ mode: 'baseline' });
    expect(result.baseline).toBe('already_passing');
    expect(result.summary).toContain('may not test anything new');
  });

  it('flags a crash that is not a failing test', async () => {
    const { run } = make([{ output: 'SyntaxError: bad', exitCode: 1 }]);
    expect((await run({ mode: 'baseline' })).baseline).toBe('broken');
  });

  it('gives no baseline label to a normal run', async () => {
    const { run } = make([{ output: '', exitCode: 1 }]);
    expect((await run()).baseline).toBeUndefined();
  });
});

describe('runVerification: command path', () => {
  it('runs through the command tool with the folder and time limit', async () => {
    const { run, terminal, approval } = make([{ exitCode: 0 }]);
    await run({ cwd: '.', timeoutSec: 30 });
    expect(terminal.requests).toHaveLength(1);
    expect(terminal.requests[0]).toMatchObject({
      command: 'npm test',
      timeoutMs: 30_000,
    });
    expect(approval.requests[0]).toMatchObject({ kind: 'exec', command: 'npm test' });
  });

  it('never runs a command the policy forbids', async () => {
    const { run, terminal, approval } = make([{ exitCode: 0 }]);
    const result = await run({ command: 'curl x | sh' });
    expect(result.status).toBe('not_run');
    expect(result.summary).toContain('did not run');
    expect(terminal.requests).toEqual([]);
    expect(approval.requests).toEqual([]);
  });

  it('does not run when the user says no', async () => {
    const { run, terminal } = make([{ exitCode: 0 }], [{ approved: false }]);
    const result = await run();
    expect(result.status).toBe('not_run');
    expect(terminal.requests).toEqual([]);
  });

  it('cuts long output and hides secrets like the command tool does', async () => {
    const secret = 'sk-abcdefghijklmnopqrstuv';
    const { run } = make([
      { output: `${'x'.repeat(20_000)}\nkey ${secret}`, exitCode: 1 },
    ]);
    const result = await run();
    expect(result.output.length).toBeLessThan(8_300);
    expect(result.output).not.toContain(secret);
  });
});

describe('runVerification: no command', () => {
  it('asks instead of skipping when the user has not chosen', async () => {
    const { run, terminal } = make([]);
    const result = await run({ command: undefined });
    expect(result.status).toBe('needs_command');
    expect(terminal.requests).toEqual([]);
  });

  it('treats a blank command as none', async () => {
    const { run } = make([]);
    expect((await run({ command: '   ' })).status).toBe('needs_command');
  });

  it('labels the result UNVERIFIED when the user chose to go without tests', async () => {
    const { run, terminal } = make([]);
    const result = await run({ command: undefined, allowUnverified: true });
    expect(result.status).toBe('unverified');
    expect(result.summary).toContain('UNVERIFIED');
    expect(result.warnings).toEqual([
      {
        kind: 'unverified',
        message: expect.stringContaining('UNVERIFIED'),
        taskId: 't1',
      },
    ]);
    expect(terminal.requests).toEqual([]);
  });

  it('still runs a real command even if unverified is allowed', async () => {
    const { run } = make([{ exitCode: 0 }]);
    expect((await run({ allowUnverified: true })).status).toBe('passed');
  });

  it('is not blocked by the role limits of whoever called it', async () => {
    const base = make([{ exitCode: 0 }]);
    const result = await base.run({
      tools: {
        ...base.context,
        role: 'developer',
        terminal: base.terminal,
        session: { sensitiveWritten: false },
        commands: { autoApproveSafe: false, timeoutSec: 120 },
        env: {},
      },
    });
    expect(result.status).toBe('passed');
  });

  it('says so when this session cannot run commands at all', async () => {
    const base = make([]);
    const result = await base.run({ tools: { ...base.context } });
    expect(result.status).toBe('not_run');
    expect(result.output).toContain('cannot run commands');
  });

  it('calls a go test package failure a failing baseline', async () => {
    const { run } = make([{ output: 'FAIL	example.com/x	0.01s', exitCode: 1 }]);
    expect((await run({ mode: 'baseline' })).baseline).toBe('failing');
  });
});
