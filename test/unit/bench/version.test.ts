import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { karigarVersion } from '../../../bench/version';

let repo: string;
const git = (...args: string[]) => {
  const who = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid'];
  // A git hook running the tests sets GIT_DIR, which would point at the real project.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)),
  );
  const run = spawnSync('git', [...who, ...args], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  });
  expect(run.status, run.stderr).toBe(0);
  return run.stdout.trim();
};
const put = (path: string, text: string) => {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
};

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'karigar-version-'));
});
afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

function committed(): string {
  git('init', '-q');
  put('src/prompt.md', 'be careful\n');
  put('bench/task.json', '{}\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'one');
  return git('rev-parse', '--short', 'HEAD');
}

describe('bench version stamp', () => {
  it('is the commit when nothing that matters has changed', async () => {
    const commit = committed();
    // What a bench run itself writes, and notes, change no score.
    put('bench/results/a.json', '{}\n');
    put('docs/BENCH_RESULTS.md', 'x\n');
    put('bench/README.md', 'x\n');

    expect(await karigarVersion(repo)).toBe(commit);
  });

  it('says there are changes when git cannot tell', async () => {
    const half = {
      isAvailable: async () => true,
      run: async (args: readonly string[]) =>
        args.includes('status')
          ? { exitCode: 128, stdout: '', stderr: 'locked' }
          : { exitCode: 0, stdout: 'abc1234\n', stderr: '' },
    };

    expect(await karigarVersion(repo, half)).toBe('abc1234+changes');
  });

  it.each([
    'src/prompt.md',
    'src/new-prompt.md',
    'bench/task.json',
    // Libraries and build settings change what runs, too.
    'package.json',
    'package-lock.json',
    'tsconfig.json',
  ])('says there are changes when %s differs from the commit', async (path) => {
    const commit = committed();
    put(path, 'be bold\n');

    expect(await karigarVersion(repo)).toBe(`${commit}+changes`);
  });

  it('is unknown outside a git repository', async () => {
    expect(await karigarVersion(repo)).toBe('unknown');
  });

  it('is unknown without git', async () => {
    const none = {
      isAvailable: async () => false,
      run: async () => ({ exitCode: 127, stdout: '', stderr: '' }),
    };

    expect(await karigarVersion(repo, none)).toBe('unknown');
  });
});
