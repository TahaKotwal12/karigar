// Cases from the T12 review. FakeTerminal only: nothing is executed.
import { describe, expect, it } from 'vitest';
import { mayAutoRun } from '../../../src/core/tools/autoRun';
import { commandEnv, scrubEnv } from '../../../src/core/tools/commandEnv';
import type { ToolContext } from '../../../src/core/tools/types';
import { FakeTerminal } from '../../fakes/fakeTerminal';
import { setup } from './setup';

async function asks(command: string, extra: Partial<ToolContext> = {}, cwd?: string) {
  const base = setup({ 'private/p.txt': 'z', '.karigarignore': 'private/' }, [
    { approved: false },
  ]);
  const terminal = new FakeTerminal([{}]);
  await base.registry.execute('execute_command', { command, cwd }, 'agent', {
    ...base.context,
    terminal,
    env: {},
    commands: { autoApproveSafe: true, timeoutSec: 120 },
    session: { sensitiveWritten: false },
    ...extra,
  });
  return base.approval.requests.length === 1 && terminal.requests.length === 0;
}

describe('commands that must not run unasked', () => {
  it.each([
    '"git" diff',
    'git "diff"',
    "git 'show'",
    'git log "-p"',
    "git log '-p'",
    'gi""t diff',
    'git d""iff',
    'git show --stat 1a2b3c4',
    'git status && git diff',
  ])('asks for %s', async (command) => {
    expect(await asks(command)).toBe(true);
  });

  it('asks before listing an ignored folder', async () => {
    expect(await asks('ls', {}, 'private')).toBe(true);
  });

  it('does not run ";" unasked on Windows, where it does not separate commands', async () => {
    const context: ToolContext = {
      ...setup().context,
      platform: 'win32',
      commands: { autoApproveSafe: true, timeoutSec: 120 },
      session: { sensitiveWritten: false },
    };
    const verdict = { decision: 'allow' as const, reason: '' };
    expect(await mayAutoRun(context, 'git status;git status', '', verdict)).toBe(false);
  });
});

describe('execute_command on Windows', () => {
  it('refuses several lines, because only the first would run', async () => {
    const base = setup();
    const result = await base.registry.execute(
      'execute_command',
      { command: 'echo a\necho b' },
      'agent',
      { ...base.context, terminal: new FakeTerminal([]), platform: 'win32' },
    );
    expect(result.content).toContain('one line');
    expect(base.approval.requests).toEqual([]);
  });

  it('never asks the timer for more than a day', async () => {
    const base = setup({}, [{ approved: true }]);
    const terminal = new FakeTerminal([{}]);
    await base.registry.execute('execute_command', { command: 'make' }, 'agent', {
      ...base.context,
      terminal,
      env: {},
      commands: { autoApproveSafe: false, timeoutSec: 9_999_999 },
    });
    expect(terminal.requests[0]?.timeoutMs).toBe(86_400_000);
  });
});

describe('command environment, second round', () => {
  it.each([
    'MYSQL_PWD',
    'SECRET_KEY_BASE',
    'SSH_PASSPHRASE',
    'DOCKER_AUTH_CONFIG',
    'NPM_CONFIG__AUTH',
    'API_KEYS',
    'SECRET_ACCESS',
  ])('removes %s', (name) => {
    expect(scrubEnv({ [name]: 'v' }).env).toEqual({});
  });

  it.each(['PWD', 'OLDPWD', 'SSH_AUTH_SOCK', 'XAUTHORITY', 'KEYBOARD'])(
    'keeps %s',
    (name) => {
      expect(scrubEnv({ [name]: 'v' }).env).toEqual({ [name]: 'v' });
    },
  );

  it('stops git treating a planted folder as a repository', () => {
    const { env } = commandEnv({});
    expect(Object.values(env)).toContain('safe.bareRepository');
    expect(Object.values(env)).toContain('explicit');
  });

  it('adds its git settings after the ones the user already has', () => {
    const { env } = commandEnv({
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'user.name',
      GIT_CONFIG_VALUE_0: 'me',
    });
    expect(env).toMatchObject({
      GIT_CONFIG_COUNT: '4',
      GIT_CONFIG_KEY_0: 'user.name',
      GIT_CONFIG_KEY_1: 'core.fsmonitor',
    });
  });
});
