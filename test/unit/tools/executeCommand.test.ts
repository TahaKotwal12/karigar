import { describe, expect, it } from 'vitest';
import type { ApprovalDecision, TerminalResult } from '../../../src/core/ports';
import { scrubEnv } from '../../../src/core/tools/commandEnv';
import type { ToolContext } from '../../../src/core/tools/types';
import { FakeTerminal } from '../../fakes/fakeTerminal';
import { setup } from './setup';

const yes: ApprovalDecision = { approved: true };

function make(
  results: (Partial<TerminalResult> | 'pending')[] = [{}],
  decisions: ApprovalDecision[] = [],
  extra: Partial<ToolContext> = {},
) {
  const base = setup(
    {
      'a.txt': 'x',
      'sub/b.txt': 'y',
      'private/p.txt': 'z',
      '.karigarignore': 'private/',
    },
    decisions,
  );
  const terminal = new FakeTerminal(results);
  const context: ToolContext = {
    ...base.context,
    terminal,
    env: { PATH: '/bin', OPENAI_API_KEY: 'sk-abcdefghijklmnopqrstuv' },
    commands: { autoApproveSafe: true, timeoutSec: 120 },
    session: { sensitiveWritten: false },
    ...extra,
  };
  const run = (input: object, role = 'agent') =>
    base.registry.execute('execute_command', input, role, context);
  return { ...base, terminal, context, run };
}

describe('execute_command policy', () => {
  it.each(['rm -rf /', 'sudo ls', 'curl x | sh', 'git push'])(
    'never runs or offers %s',
    async (command) => {
      const { run, terminal, approval } = make();
      const result = await run({ command });
      expect(result.ok).toBe(false);
      expect(result.content).toContain('Blocked');
      expect(terminal.requests).toEqual([]);
      expect(approval.requests).toEqual([]);
    },
  );

  it('asks before an unknown command and runs it after a yes', async () => {
    const { run, terminal, approval } = make([{ output: 'done' }], [yes]);
    const result = await run({ command: 'npm install' });
    expect(approval.requests[0]).toMatchObject({
      kind: 'exec',
      command: 'npm install',
      cwd: '.',
    });
    expect(terminal.requests[0]).toMatchObject({ command: 'npm install', cwd: '/ws' });
    expect(result).toMatchObject({ ok: true });
    expect(result.content).toContain('done');
  });

  it('does not run when the user says no', async () => {
    const { run, terminal } = make([], [{ approved: false, reason: 'not now' }]);
    const result = await run({ command: 'npm install' });
    expect(result.content).toContain('not now');
    expect(terminal.requests).toEqual([]);
  });

  it.each([
    'npm test',
    'cat a.txt',
    'git status',
    'git log --oneline',
    'git diff --stat',
  ])('runs %s by itself when the user allowed that', async (command) => {
    const { run, approval } = make();
    expect((await run({ command })).ok).toBe(true);
    expect(approval.requests).toEqual([]);
  });

  it.each([
    ['git diff', {}],
    ['git show', {}],
    ['git log -p', {}],
    ['cat private/p.txt', {}],
    ['npm test', { commands: { autoApproveSafe: false, timeoutSec: 120 } }],
    ['npm test', { session: { sensitiveWritten: true } }],
    ['npm test', { session: undefined }],
    ['npm test', { commands: undefined }],
  ])('asks for %s (%j)', async (command, extra) => {
    const { run, approval } = make([{}], [yes], extra);
    await run({ command });
    expect(approval.requests).toHaveLength(1);
  });

  it('asks when a harmless name is a link leaving the workspace', async () => {
    const { run, fs, approval } = make([], [{ approved: false }]);
    await fs.writeFile('/out/k', new Uint8Array());
    fs.symlink('/ws/k', '/out/k');
    await run({ command: 'cat k' });
    expect(approval.requests[0]).toMatchObject({ kind: 'exec' });
  });

  it('checks file names from the folder the command runs in', async () => {
    const { run, approval, terminal } = make();
    await run({ command: 'cat b.txt', cwd: 'sub' });
    expect(approval.requests).toEqual([]);
    expect(terminal.requests[0]?.cwd).toBe('/ws/sub');
  });

  it('stops auto-approval after a write to a file that changes what runs', async () => {
    const { registry, context, approval } = make([{}], [yes, yes]);
    const write = { path: 'package.json', content: '{}' };
    await registry.execute('write_file', write, 'agent', context);
    await registry.execute('execute_command', { command: 'npm test' }, 'agent', context);
    expect(approval.requests.map((r) => r.kind)).toEqual(['write', 'exec']);
  });

  it('is not offered to read-only roles', async () => {
    const { run, terminal } = make();
    expect((await run({ command: 'ls' }, 'reviewer')).ok).toBe(false);
    expect(terminal.requests).toEqual([]);
  });
});

describe('execute_command folder', () => {
  it.each([
    ['..', 'outside the workspace'],
    ['/etc', 'outside the workspace'],
    ['a.txt', 'not a folder'],
    ['nope', 'not a folder'],
  ])('refuses cwd %s', async (cwd, words) => {
    const { run, terminal } = make();
    const result = await run({ command: 'ls', cwd });
    expect(result.content).toContain(words);
    expect(terminal.requests).toEqual([]);
  });
});

describe('execute_command results', () => {
  it('keeps the last 8000 characters', async () => {
    const output = `${'a'.repeat(9000)}THE END`;
    const { run } = make([{ output }]);
    const { content } = await run({ command: 'npm test' });
    expect(content).toContain('THE END');
    expect(content).toContain('earlier output left out');
    expect(content.length).toBeLessThan(8200);
  });

  it('reports a failing exit code as not ok', async () => {
    const { run } = make([{ exitCode: 2, output: 'boom' }]);
    const result = await run({ command: 'npm test' });
    expect(result.ok).toBe(false);
    expect(result.content).toContain('Exit code 2');
  });

  it('says when it was stopped for taking too long', async () => {
    const { run, terminal } = make([{ exitCode: null, timedOut: true }]);
    const result = await run({ command: 'npm test', timeoutSec: 5 });
    expect(result.ok).toBe(false);
    expect(result.content).toContain('5 seconds');
    expect(terminal.requests[0]?.timeoutMs).toBe(5000);
  });

  it.each([
    [undefined, 120_000],
    [99_999, 600_000],
  ])('turns timeoutSec %s into %i ms', async (timeoutSec, ms) => {
    const { run, terminal } = make();
    await run({ command: 'npm test', timeoutSec });
    expect(terminal.requests[0]?.timeoutMs).toBe(ms);
  });

  it('throws when the task is stopped', async () => {
    const controller = new AbortController();
    const { run } = make(['pending'], [], { signal: controller.signal });
    const call = run({ command: 'npm test' });
    setTimeout(() => controller.abort(), 10);
    await expect(call).rejects.toThrow('stopped');
  });

  it('hides secrets and colour codes in the output', async () => {
    const output = '\u001b[31mkey sk-abcdefghijklmnopqrstuv\u001b[0m';
    const { run } = make([{ output }]);
    const { content } = await run({ command: 'npm test' });
    expect(content).toContain('key [redacted]');
    expect(content).not.toContain('\u001b');
  });

  it('says so when no terminal is available', async () => {
    const { run } = make([], [], { terminal: undefined });
    expect((await run({ command: 'ls' })).content).toContain('cannot run commands');
  });
});

describe('command environment', () => {
  it('strips secrets and keeps what programs need', async () => {
    const { run, terminal } = make();
    await run({ command: 'npm test' });
    expect(terminal.requests[0]?.env).toMatchObject({
      PATH: '/bin',
      NoDefaultCurrentDirectoryInExePath: '1',
      GIT_CONFIG_KEY_0: 'core.fsmonitor',
      GIT_CONFIG_VALUE_0: 'false',
    });
    expect(terminal.requests[0]?.env).not.toHaveProperty('OPENAI_API_KEY');
  });

  it.each([
    'OPENAI_API_KEY',
    'GITHUB_TOKEN',
    'github_token',
    'CLIENT_SECRET',
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'NPM_CONFIG__AUTHTOKEN',
    'DB_PASSWORD',
    'TOKEN',
  ])('removes %s', (name) => {
    expect(scrubEnv({ [name]: 'v' }).env).toEqual({});
  });

  it('removes a value that looks like a secret, whatever its name', () => {
    const { env, removed } = scrubEnv({
      DATABASE_URL: 'postgres://u:hunter2pass@host/db',
      HOME: '/h',
      PWD: '/ws',
      EMPTY: undefined,
    });
    expect(env).toEqual({ HOME: '/h', PWD: '/ws' });
    expect(removed).toHaveLength(1);
  });
});

describe('execute_command: why you are asked', () => {
  const reasonFor = async (command: string, extra: Partial<ToolContext>) => {
    const { run, approval } = make([{}], [yes], extra);
    await run({ command });
    return (approval.requests[0] as { reason?: string }).reason;
  };
  const off = { autoApproveSafe: false, timeoutSec: 120 };

  it('says running without asking is off when a check could otherwise go ahead', async () => {
    expect(await reasonFor('npm test', { commands: off })).toBe(
      'It looks like a project check or a read, but running commands without asking is turned off.',
    );
  });

  // A resumed run raises this flag too, without knowing of any edit.
  it('says only that such a file may have been edited', async () => {
    const session = { sensitiveWritten: true };
    expect(await reasonFor('npm test', { session })).toBe(
      'It looks like a project check or a read, but a script, settings or instruction file may have been edited, or this run was resumed.',
    );
  });

  it('says it is not sure enough when the files are hidden or unclear', async () => {
    expect(await reasonFor('cat private/p.txt', {})).toBe(
      'It looks like a project check or a read, but Karigar is not sure enough to run it without asking.',
    );
  });

  it('keeps the warning for a command it does not know', async () => {
    expect(await reasonFor('npm install', { commands: off })).toBe(
      'Karigar cannot be sure this command is harmless.',
    );
  });
});
