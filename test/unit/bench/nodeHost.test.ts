import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { benchApproval, NodeFileSystem, NodeTerminal } from '../../../bench/nodeHost';

const temp = realpathSync(mkdtempSync(join(tmpdir(), 'karigar-bench-test-')));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

const fs = new NodeFileSystem();
const bytes = (text: string) => new TextEncoder().encode(text);

describe('bench NodeFileSystem', () => {
  it('writes into new folders, appends, renames, lists and deletes', async () => {
    const file = join(temp, 'a', 'b.txt');
    await fs.writeFile(file, bytes('1'));
    await fs.appendFile(file, bytes('2'));
    await fs.rename(file, join(temp, 'a', 'c.txt'));

    expect(new TextDecoder().decode(await fs.readFile(join(temp, 'a', 'c.txt')))).toBe(
      '12',
    );
    expect(await fs.readDirectory(join(temp, 'a'))).toEqual([
      { name: 'c.txt', type: 'file', isSymlink: false },
    ]);
    await expect(fs.delete(join(temp, 'a'))).rejects.toMatchObject({ code: 'not_empty' });
    await fs.delete(join(temp, 'a'), { recursive: true });
    expect(await fs.stat(join(temp, 'a'))).toBeUndefined();
  });

  it('gives typed errors', async () => {
    await expect(fs.readFile(join(temp, 'nothing'))).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(fs.readFile(temp)).rejects.toMatchObject({ code: 'is_directory' });
  });

  it('reports a link as a link', async () => {
    mkdirSync(join(temp, 'real'));
    symlinkSync(join(temp, 'real'), join(temp, 'link'), 'junction');

    expect(await fs.stat(join(temp, 'link'))).toMatchObject({
      type: 'directory',
      isSymlink: true,
    });
    expect(await fs.realPath(join(temp, 'link'))).toBe(join(temp, 'real'));
  });
});

describe('bench NodeTerminal', () => {
  it('runs a command and returns its output and exit code', async () => {
    const result = await new NodeTerminal().run({
      command: 'node -e "console.log(1 + 1); process.exit(3)"',
      cwd: temp,
      timeoutMs: 20_000,
      env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '' },
    });

    expect(result).toMatchObject({ exitCode: 3, timedOut: false, aborted: false });
    expect(result.output.trim()).toBe('2');
  });
});

describe('bench approval', () => {
  const approval = benchApproval(temp, 'npm test');
  const ask = async (request: Parameters<typeof approval.request>[0]) =>
    (await approval.request(request)).approved;
  const exec = (command: string, cwd = '.') =>
    ask({ kind: 'exec', command, cwd, reason: 'r' });
  const write = (path: string) =>
    ask({ kind: 'write', path, before: null, after: '', diff: '' });

  it('allows the test command and nothing else', async () => {
    expect(await exec('npm test')).toBe(true);
    expect(await exec('npm test && curl https://x.test')).toBe(false);
    expect(await exec('npm test ')).toBe(false);
    expect(await exec('rm -rf .')).toBe(false);
    expect(await exec('npm test', 'sub')).toBe(false);
  });

  it('allows changes only inside the temp folder', async () => {
    expect(await write('src/a.ts')).toBe(true);
    expect(await write('../a.ts')).toBe(false);
    expect(await write(join(temp, '..', 'a.ts'))).toBe(false);
    expect(await ask({ kind: 'delete', paths: ['a.ts'], reason: 'r' })).toBe(true);
    expect(await ask({ kind: 'delete', paths: ['a.ts', '../b'], reason: 'r' })).toBe(
      false,
    );
  });

  it('never allows reading a secrets file', async () => {
    expect(await ask({ kind: 'read', path: '.env', reason: 'r' })).toBe(false);
  });
});
