// Problems found in review. Real git in temporary folders.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ShadowGit,
  type ShadowGitOptions,
} from '../../../src/core/checkpoints/shadowGit';
import type { ApprovalPort, GitPort } from '../../../src/core/ports';
import { NodeGit } from '../../../src/host/git';
import { FakeApproval } from '../../fakes/fakeApproval';
import { nodeFileSystem } from '../../fakes/nodeFileSystem';

let base: string;
let root: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'karigar-cp-'));
  root = join(base, 'work');
  mkdirSync(root);
});

afterEach(() => rm(base, { recursive: true, force: true, maxRetries: 5 }));

const put = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const shadow = (extra: Partial<ShadowGitOptions> = {}) =>
  new ShadowGit({
    git: new NodeGit(),
    fs: nodeFileSystem,
    root,
    storage: join(base, 'storage'),
    ...extra,
  });
const take = async (cp: ShadowGit) => (await cp.snapshot('s')).id ?? '';
const approve = () => ({ approval: new FakeApproval([{ approved: true }]) });
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

describe('ShadowGit after review', () => {
  it('keeps files edited while the delete question was open', async () => {
    put('changed.txt', 'old');
    const cp = shadow();
    const before = await take(cp);
    put('changed.txt', 'agent');
    put('added.txt', 'agent');
    put('other.txt', 'agent');
    const approval: ApprovalPort = {
      async request() {
        put('changed.txt', 'typed meanwhile');
        put('added.txt', 'typed meanwhile');
        return { approved: true };
      },
    };

    const result = await cp.restore(before, { approval });

    expect(read('changed.txt')).toBe('typed meanwhile');
    expect(read('added.txt')).toBe('typed meanwhile');
    expect(existsSync(join(root, 'other.txt'))).toBe(false);
    expect(result.kept.sort()).toEqual(['added.txt', 'changed.txt']);
  });

  it('keeps edits made while the question was open when the answer is no', async () => {
    put('changed.txt', 'old');
    const cp = shadow();
    const before = await take(cp);
    put('changed.txt', 'agent');
    put('added.txt', 'agent');
    const approval: ApprovalPort = {
      async request() {
        put('changed.txt', 'typed meanwhile');
        return { approved: false };
      },
    };
    const result = await cp.restore(before, { approval });
    expect(read('changed.txt')).toBe('typed meanwhile');
    expect(result.kept.sort()).toEqual(['added.txt', 'changed.txt']);
  });

  it('takes only wanted files when a file turns into a folder', async () => {
    put('.gitignore', '*.log\n');
    put('b', 'was a file');
    const cp = shadow();
    await take(cp);
    await rm(join(root, 'b'));
    put('b/.env', 'SECRET');
    put('b/node_modules/m', 'DEP');
    put('b/x.log', 'LOG');
    put('b/ok', 'FINE');
    const patch = await cp.diff(EMPTY_TREE, await take(cp));
    expect(patch).toContain('FINE');
    expect(patch).not.toMatch(/SECRET|DEP|LOG|was a file/);
  });

  it('does not let "!" lines in .gitignore undo the built-ins or .karigarignore', async () => {
    put('.gitignore', '!dist/\n!node_modules/\n!private/\n');
    put('.karigarignore', 'private/\n');
    put('dist/d.js', 'BUILT');
    put('node_modules/m.js', 'DEP');
    put('private/p.txt', 'PRIVATE');
    put('ok [1].txt', 'FINE');
    const cp = shadow();
    const patch = await cp.diff(EMPTY_TREE, await take(cp));
    expect(patch).toContain('FINE');
    expect(patch).not.toMatch(/BUILT|DEP|PRIVATE/);
  });

  it('forgets a file once it is ignored, and never overwrites it then', async () => {
    put('notes.txt', 'first');
    const cp = shadow();
    const before = await take(cp);
    put('.karigarignore', 'notes.txt\n');
    put('notes.txt', 'unsaved');
    const result = await cp.restore(before, approve());
    expect(read('notes.txt')).toBe('unsaved');
    expect(result.kept).toContain('notes.txt');
  });

  it.each(['//server/share/project', 'C:/', '/'])('stays off for %s', async (folder) => {
    const result = await shadow({ root: folder }).snapshot('s');
    expect(result.id).toBeUndefined();
    expect(result.warning).toMatch(/off/);
  });

  it('switches off after failing three times in a row', async () => {
    const real = new NodeGit();
    const git: GitPort = {
      isAvailable: () => real.isAvailable(),
      run: (args, options) =>
        args.includes('ls-files')
          ? Promise.resolve({ exitCode: 1, stdout: '', stderr: 'too slow' })
          : real.run(args, options),
    };
    const cp = shadow({ git });
    await cp.snapshot('1');
    await cp.snapshot('2');
    expect((await cp.snapshot('3')).warning).toMatch(/off/);
    expect(await cp.snapshot('4')).toEqual({});
  });

  it('names the safety copy when a restore stops halfway', async () => {
    put('a.txt', 'old');
    const real = new NodeGit();
    const git: GitPort = {
      isAvailable: () => real.isAvailable(),
      run: (args, options) =>
        args.includes('checkout')
          ? Promise.resolve({ exitCode: 1, stdout: '', stderr: 'file in use' })
          : real.run(args, options),
    };
    const cp = shadow({ git });
    const before = await take(cp);
    put('a.txt', 'new');
    await expect(cp.restore(before, approve())).rejects.toMatchObject({
      code: 'partial',
      safetyId: expect.stringMatching(/^[0-9a-f]{40}$/),
    });
  });

  it('recovers from lock files left by a killed git', async () => {
    put('a.txt', 'x');
    await take(shadow());
    const store = join(base, 'storage', 'shadow-git');
    const [name = ''] = await nodeFileSystem
      .readDirectory(store)
      .then((entries) => entries.map((entry) => entry.name));
    const head = readFileSync(join(store, name, 'HEAD'), 'utf8')
      .slice(5)
      .trim();
    for (const lock of ['index.lock', 'HEAD.lock', `${head}.lock`]) {
      writeFileSync(join(store, name, lock), '');
    }
    expect(await take(shadow())).not.toBe('');
  });
});
