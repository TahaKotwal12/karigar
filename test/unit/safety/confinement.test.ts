import { describe, expect, it } from 'vitest';
import { PolicyDeniedError } from '../../../src/core/errors';
import type { FileSystemPort } from '../../../src/core/ports';
import { confine } from '../../../src/core/safety/confinement';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';

function unix() {
  const fs = new InMemoryFileSystem({
    '/work/src/a.ts': 'a',
    '/work/.env': 's',
    '/outside/secret': 's',
    '/work-evil/x': 'x',
  });
  fs.symlink('/work/out', '/outside');
  fs.symlink('/work/inside', 'src');
  fs.symlink('/work/broken', '/outside/not-there');
  fs.symlink('/work/alias', '.env');
  fs.symlink('/link-root', '/work');
  return fs;
}

const posixRun = (requested: string, root = '/work') =>
  confine(unix(), root, requested, { platform: 'linux' });

describe('confinement on unix', () => {
  it.each([
    ['src/a.ts', 'src/a.ts'],
    ['./src/../src/a.ts', 'src/a.ts'],
    ['/work/src/a.ts', 'src/a.ts'],
    ['new/deep/file.ts', 'new/deep/file.ts'],
    ['inside/a.ts', 'src/a.ts'],
    ['.', ''],
    ['..hidden', '..hidden'],
  ])('allows %s', async (requested, relative) => {
    await expect(posixRun(requested)).resolves.toMatchObject({ relative });
  });

  it.each([
    '../outside/secret',
    'src/../../outside/secret',
    '/outside/secret',
    '/work-evil/x',
    '/etc/passwd',
    'out/secret',
    'out/new-file',
    'broken',
    'broken/child',
    '',
    'a\0b',
    '..',
    '/WORK/src/a.ts',
  ])('denies "%s"', async (requested) => {
    await expect(posixRun(requested)).rejects.toBeInstanceOf(PolicyDeniedError);
  });

  it('reports both the asked and the real name of a link', async () => {
    await expect(posixRun('alias')).resolves.toMatchObject({
      absolute: '/work/.env',
      relative: '.env',
      requested: 'alias',
    });
  });

  it('works when the workspace itself is a link', async () => {
    await expect(posixRun('src/a.ts', '/link-root')).resolves.toMatchObject({
      relative: 'src/a.ts',
    });
    await expect(posixRun('/work/src/a.ts', '/link-root')).resolves.toBeDefined();
  });

  it('ignores letter case on macOS', async () => {
    await expect(
      confine(unix(), '/work', '/WORK/new', { platform: 'darwin' }),
    ).resolves.toBeDefined();
  });
});

/** Windows paths cannot live in the fake disk, so this one records lookups. */
function windows(real: Record<string, string> = {}) {
  const asked: string[] = [];
  const fs = {
    stat: async (path: string) => {
      asked.push(path);
      return { type: 'directory' as const, size: 0, isSymlink: false };
    },
    realPath: async (path: string) => real[path] ?? path,
  } as unknown as FileSystemPort;
  const run = (requested: string, root = 'C:\\work') =>
    confine(fs, root, requested, { platform: 'win32' });
  return { run, asked };
}

describe('confinement on Windows', () => {
  it.each([
    ['src\\a.ts', 'src/a.ts'],
    ['src/a.ts', 'src/a.ts'],
    ['c:\\WORK\\src\\a.ts', 'src/a.ts'],
  ])('allows %s', async (requested, relative) => {
    await expect(windows().run(requested)).resolves.toMatchObject({ relative });
  });

  it.each([
    'D:\\other',
    'C:\\Windows\\system32',
    'C:relative',
    '..\\x',
    '\\Windows',
    '\\\\server\\share\\x',
    '//server/share/x',
    '\\\\?\\C:\\work\\a',
    '\\\\.\\pipe\\x',
    'a.txt:stream',
    '.env::$DATA',
    '.git.\\config',
    '.env ',
    'src\\CON',
    'nul.txt',
    'GIT~1\\config',
  ])('denies %s without touching the disk', async (requested) => {
    const { run, asked } = windows();

    await expect(run(requested)).rejects.toBeInstanceOf(PolicyDeniedError);
    expect(asked).toEqual([]);
  });

  it('allows files inside a workspace on a network share', async () => {
    await expect(windows().run('a.ts', '\\\\server\\share\\work')).resolves.toMatchObject(
      { relative: 'a.ts' },
    );
  });

  it('denies a junction that leads to another drive', async () => {
    const { run } = windows({ 'C:\\work\\j': 'D:\\secret' });

    await expect(run('j')).rejects.toBeInstanceOf(PolicyDeniedError);
  });
});
