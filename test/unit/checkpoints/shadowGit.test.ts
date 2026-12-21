// Real git in temporary folders: no network, nothing outside the temp folder.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ShadowGit,
  type ShadowGitOptions,
} from '../../../src/core/checkpoints/shadowGit';
import { AbortedError, CheckpointError } from '../../../src/core/errors';
import type { ApprovalDecision, GitPort } from '../../../src/core/ports';
import { NodeGit } from '../../../src/host/git';
import { FakeApproval } from '../../fakes/fakeApproval';
import { nodeFileSystem } from '../../fakes/nodeFileSystem';

let base: string;
let root: string;
let storage: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'karigar-cp-'));
  root = join(base, 'work');
  storage = join(base, 'storage');
  mkdirSync(root);
});

afterEach(() => rm(base, { recursive: true, force: true, maxRetries: 5 }));

const put = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const there = (path: string) => existsSync(join(root, path));
const remove = (path: string) => rm(join(root, path), { recursive: true });
const userGit = (...args: string[]) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8' });

const shadow = (extra: Partial<ShadowGitOptions> = {}) =>
  new ShadowGit({
    git: new NodeGit(),
    fs: nodeFileSystem,
    root,
    storage,
    ...extra,
  });

async function taken(cp: ShadowGit, label = 'step'): Promise<string> {
  const result = await cp.snapshot(label);
  expect(result.warning).toBeUndefined();
  return result.id ?? '';
}

const yes = (...decisions: ApprovalDecision[]) => ({
  approval: new FakeApproval(decisions.length ? decisions : [{ approved: true }]),
});

describe('ShadowGit snapshots', () => {
  it('captures untracked files without any git in the workspace', async () => {
    put('a.txt', 'one');
    put('deep/b.txt', 'two');
    const cp = shadow();
    const first = await taken(cp, 'first');
    put('a.txt', 'changed');
    const second = await taken(cp, 'second');

    expect(there('.git')).toBe(false);
    expect((await cp.list()).map(({ id, label }) => [id, label])).toEqual([
      [second, 'second'],
      [first, 'first'],
    ]);
    const patch = await cp.diff(first, second);
    expect(patch).toContain('-one');
    expect(patch).toContain('+changed');
  });

  it('lists nothing before the first snapshot', async () => {
    expect(await shadow().list()).toEqual([]);
  });

  it('keeps ignored files and secret files out, even if .gitignore asks for them', async () => {
    put('.gitignore', 'secret.log\n!.env\n');
    put('.karigarignore', 'private/\n');
    put('secret.log', 'x');
    put('private/p.txt', 'x');
    put('node_modules/m/i.js', 'x');
    put('.env', 'KEY=1');
    put('app/.env.local', 'KEY=2');
    put('keep.txt', 'x');
    const cp = shadow();
    const id = await taken(cp);
    await taken(cp);
    put('keep.txt', 'y');
    const patch = await cp.diff(id, await taken(cp));
    expect(patch).toContain('keep.txt');
    put('empty', '');
    const everything = await cp.diff(
      '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
      await taken(cp),
    );
    expect(everything).toContain('keep.txt');
    expect(everything).not.toMatch(/KEY=|secret\.log b|private\/p|node_modules\/m/);
  });

  it('warns about a nested repository and leaves it out', async () => {
    put('a.txt', 'x');
    put('lib/c.txt', 'x');
    execFileSync('git', ['init', '-q'], { cwd: join(root, 'lib') });
    const cp = shadow();
    const result = await cp.snapshot('s');
    expect(result.id).toBeDefined();
    expect(result.warning).toContain('lib');
    expect((await cp.snapshot('t')).warning).toBeUndefined();
  });

  it('rejects ids that are not snapshot ids', async () => {
    const cp = shadow();
    await expect(cp.diff('--output=x', 'HEAD')).rejects.toThrow(CheckpointError);
    await expect(cp.restore('HEAD', yes())).rejects.toThrow(CheckpointError);
  });

  it('stops when the task is aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(shadow().snapshot('s', controller.signal)).rejects.toThrow(AbortedError);
  });
});

describe('ShadowGit restore', () => {
  it('knows whether anything differs from a restore point', async () => {
    put('a.txt', 'one');
    const cp = shadow();
    const before = await taken(cp);
    await taken(cp);
    expect(await cp.changedSince(before)).toBe(false);

    put('new.txt', 'two');

    expect(await cp.changedSince(before)).toBe(true);
  });

  it('puts changed and deleted files back, and can be undone', async () => {
    put('a.txt', 'one\r\ntwo\n');
    put('gone/b.txt', 'bee');
    put('.gitattributes', '* text=auto eol=crlf\n');
    const cp = shadow();
    const before = await taken(cp);
    put('a.txt', 'broken');
    await remove('gone');

    const result = await cp.restore(before, yes());

    expect(read('a.txt')).toBe('one\r\ntwo\n');
    expect(read('gone/b.txt')).toBe('bee');
    expect(result.restored.sort()).toEqual(['a.txt', 'gone/b.txt']);
    expect(result.deleted).toEqual([]);

    await cp.restore(result.safetyId, yes());
    expect(read('a.txt')).toBe('broken');
  });

  it('deletes added files only after approval', async () => {
    put('a.txt', 'one');
    const cp = shadow();
    const before = await taken(cp);
    put('new/[x] file.txt', 'n');
    const approval = yes();

    const result = await cp.restore(before, approval);

    expect(approval.approval.requests).toMatchObject([
      { kind: 'delete', paths: ['new/[x] file.txt'] },
    ]);
    expect(there('new')).toBe(false);
    expect(result.deleted).toEqual(['new/[x] file.txt']);
  });

  it('keeps added files when the user says no, but still restores the rest', async () => {
    put('a.txt', 'one');
    const cp = shadow();
    const before = await taken(cp);
    put('a.txt', 'two');
    put('new.txt', 'n');

    const result = await cp.restore(before, yes({ approved: false }));

    expect(read('a.txt')).toBe('one');
    expect(read('new.txt')).toBe('n');
    expect(result.kept).toEqual(['new.txt']);
  });

  it('does not offer to delete a file that was ignored at snapshot time', async () => {
    put('.gitignore', 'data.db\n');
    put('data.db', 'precious');
    const cp = shadow();
    const before = await taken(cp);
    put('.gitignore', '');
    const approval = yes();

    await cp.restore(before, approval);

    expect(approval.approval.requests).toEqual([]);
    expect(read('data.db')).toBe('precious');
  });

  it('never overwrites something that is not in the safety snapshot', async () => {
    put('a.txt', 'old');
    put('b', 'file');
    const cp = shadow();
    const before = await taken(cp);
    await remove('a.txt');
    await remove('b');
    await taken(cp);
    put('.gitignore', 'a.txt\n');
    put('a.txt', 'never saved');
    put('b/inside.txt', 'new');

    const result = await cp.restore(before, yes({ approved: false }));

    expect(read('a.txt')).toBe('never saved');
    expect(read('b/inside.txt')).toBe('new');
    expect(result.kept).toEqual(expect.arrayContaining(['a.txt', 'b']));
  });

  it('swaps a folder back to a file once the new files are approved for deletion', async () => {
    put('b', 'file');
    const cp = shadow();
    const before = await taken(cp);
    await remove('b');
    put('b/inside.txt', 'new');

    await cp.restore(before, yes());

    expect(read('b')).toBe('file');
  });
});

describe("ShadowGit and the user's own repository", () => {
  const state = () => [
    readFileSync(join(root, '.git', 'HEAD'), 'utf8'),
    userGit('for-each-ref'),
    userGit('rev-parse', 'HEAD'),
    userGit('status', '--porcelain'),
    // What is staged. The raw index also records timestamps, which status refreshes.
    userGit('ls-files', '-s'),
  ];

  it('leaves HEAD, refs and the index unchanged', async () => {
    userGit('init', '-q');
    put('a.txt', 'one');
    userGit('add', 'a.txt');
    userGit('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'mine');
    put('b.txt', 'untracked');
    const expected = state();

    const cp = shadow();
    const before = await taken(cp);
    put('a.txt', 'two');
    put('c.txt', 'three');
    await cp.restore(before, yes());

    expect(state()).toEqual(expected);
  });

  it('ignores GIT_ environment variables pointing at another repository', async () => {
    put('a.txt', 'one');
    const index = join(base, 'foreign-index');
    process.env.GIT_INDEX_FILE = index;
    try {
      await taken(shadow());
    } finally {
      delete process.env.GIT_INDEX_FILE;
    }
    expect(existsSync(index)).toBe(false);
  });
});

describe('ShadowGit guards', () => {
  const disabled = async (cp: ShadowGit, words: RegExp) => {
    const first = await cp.snapshot('s');
    expect(first.id).toBeUndefined();
    expect(first.warning).toMatch(words);
    // Said once, not before every tool call.
    expect(await cp.snapshot('t')).toEqual({});
    await expect(cp.restore('0123abc', yes())).rejects.toThrow(CheckpointError);
  };

  it('turns itself off when git is missing', async () => {
    const git = new NodeGit({ path: join(base, 'no-such-folder') });
    expect(await git.isAvailable()).toBe(false);
    await disabled(shadow({ git }), /git/i);
  });

  it('turns itself off with too many files', async () => {
    put('a', '1');
    put('b', '2');
    put('c', '3');
    await disabled(shadow({ maxFiles: 2 }), /files/);
  });

  it('turns itself off when the files are too big', async () => {
    put('a', 'x'.repeat(100));
    await disabled(shadow({ maxBytes: 10 }), /large|big/);
  });

  it('turns itself off when the project grows past the limit later', async () => {
    put('a', '1');
    const cp = shadow({ maxFiles: 2 });
    await taken(cp);
    put('b', '2');
    put('c', '3');
    expect((await cp.snapshot('s')).warning).toMatch(/files/);
  });

  it('refuses to keep its storage inside the workspace', async () => {
    await disabled(shadow({ storage: join(root, 'store') }), /inside/);
    expect(there('store')).toBe(false);
  });

  it('reports a failing git without switching off', async () => {
    put('a', '1');
    const real = new NodeGit();
    let broken = true;
    const git: GitPort = {
      isAvailable: () => real.isAvailable(),
      run: (args, options) =>
        broken && args.includes('commit')
          ? Promise.resolve({ exitCode: 1, stdout: '', stderr: 'boom' })
          : real.run(args, options),
    };
    const cp = shadow({ git });
    expect((await cp.snapshot('s')).warning).toBeDefined();
    broken = false;
    expect((await cp.snapshot('t')).id).toBeDefined();
  });
});
