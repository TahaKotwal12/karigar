import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { chmodSync, lstatSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const vscode = vi.hoisted(() => {
  class FileSystemError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  }
  return {
    FileSystemError,
    FileType: { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 },
    Uri: { file: (fsPath: string) => ({ fsPath }) },
    workspace: {
      fs: {
        readFile: vi.fn(),
        writeFile: vi.fn(),
        stat: vi.fn(),
        readDirectory: vi.fn(),
        createDirectory: vi.fn(),
        delete: vi.fn(),
      },
    },
  };
});
vi.mock('vscode', () => vscode);

const { VsCodeFileSystem } = await import('../../../src/host/fileSystem');
const { confine } = await import('../../../src/core/safety/confinement');

const api = vscode.workspace.fs;
const files = new VsCodeFileSystem();
const missing = () => Promise.reject(new vscode.FileSystemError('FileNotFound'));

// Inside the project: the node-based operations need a real folder.
const base = resolve('node_modules/.karigar-test');
mkdirSync(base, { recursive: true });
const temp = mkdtempSync(join(base, 'fs-'));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

beforeEach(() => vi.resetAllMocks());

describe('VsCodeFileSystem', () => {
  it('reads through vscode', async () => {
    api.readFile.mockResolvedValue(new Uint8Array([1]));
    expect(await files.readFile('/a')).toEqual(new Uint8Array([1]));
    expect(api.readFile).toHaveBeenCalledWith({ fsPath: '/a' });
  });

  it.each([
    ['FileNotFound', 'not_found'],
    ['FileIsADirectory', 'is_directory'],
    ['FileNotADirectory', 'not_directory'],
    ['FileExists', 'not_directory'],
    ['NoPermissions', 'unavailable'],
    ['Unavailable', 'unavailable'],
    ['EPERM', 'unavailable'],
    ['EBUSY', 'unavailable'],
  ])('turns %s into %s', async (code, expected) => {
    api.readFile.mockRejectedValue(new vscode.FileSystemError(code));
    await expect(files.readFile('/a')).rejects.toMatchObject({ code: expected });
  });

  it('passes other failures on unchanged', async () => {
    const failure = new vscode.FileSystemError('Surprise');
    api.readFile.mockRejectedValue(failure);
    await expect(files.readFile('/a')).rejects.toBe(failure);
  });

  it('creates the parent folder before writing', async () => {
    await files.writeFile('/dir/a', new Uint8Array());
    expect(api.createDirectory).toHaveBeenCalledWith({ fsPath: '/dir' });
    expect(api.writeFile).toHaveBeenCalled();
  });

  it.each([
    [1, 'file', false],
    [2, 'directory', false],
    [65, 'file', true],
    [66, 'directory', true],
    [64, 'missing', true],
  ])('reports file type %i as %s', async (type, kind, isSymlink) => {
    api.stat.mockResolvedValue({ type, size: 3 });
    expect(await files.stat('/a')).toEqual({ type: kind, size: 3, isSymlink });
  });

  it('answers undefined when nothing is there', async () => {
    api.stat.mockImplementation(missing);
    expect(await files.stat('/a')).toBeUndefined();
  });

  it('lists a folder', async () => {
    api.readDirectory.mockResolvedValue([
      ['a', 1],
      ['l', 66],
    ]);
    expect(await files.readDirectory('/d')).toEqual([
      { name: 'a', type: 'file', isSymlink: false },
      { name: 'l', type: 'directory', isSymlink: true },
    ]);
  });

  it('will not delete a folder with things in it unless asked', async () => {
    api.stat.mockResolvedValue({ type: 2, size: 0 });
    api.readDirectory.mockResolvedValue([['a', 1]]);
    await expect(files.delete('/d')).rejects.toMatchObject({ code: 'not_empty' });
    expect(api.delete).not.toHaveBeenCalled();
    await files.delete('/d', { recursive: true });
    expect(api.delete).toHaveBeenCalledWith(
      { fsPath: '/d' },
      { recursive: true, useTrash: false },
    );
  });

  it('keeps the permissions of the file it replaces', async () => {
    const from = join(temp, 'new-script');
    const to = join(temp, 'script');
    writeFileSync(to, 'old');
    chmodSync(to, 0o755);
    writeFileSync(from, 'new');
    const mode = statSync(to).mode;
    await files.rename(from, to);
    expect(statSync(to).mode).toBe(mode);
  });

  it('says is_directory when renaming a file onto a folder', async () => {
    const from = join(temp, 'file');
    const to = join(temp, 'folder');
    writeFileSync(from, 'x');
    mkdirSync(to);
    api.stat.mockResolvedValue({ type: 2, size: 0 });
    await expect(files.rename(from, to)).rejects.toMatchObject({ code: 'is_directory' });
  });

  it('appends, renames over a file and finds the real path', async () => {
    const a = join(temp, 'a');
    const b = join(temp, 'b');
    api.createDirectory.mockResolvedValue(undefined);
    await files.appendFile(a, new TextEncoder().encode('1'));
    await files.appendFile(a, new TextEncoder().encode('2'));
    writeFileSync(b, 'old');
    await files.rename(a, b);
    expect(readFileSync(b, 'utf8')).toBe('12');
    expect(await files.realPath(b)).toBe(realpathSync.native(b));
    await expect(files.rename(a, b)).rejects.toMatchObject({ code: 'not_found' });
    await expect(files.realPath(a)).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('confinement on a real disk', () => {
  // A junction on Windows (no admin rights needed), a symlink elsewhere.
  const work = join(temp, 'work');
  const outside = join(temp, 'outside');
  mkdirSync(work);
  mkdirSync(outside);
  writeFileSync(join(work, 'a.ts'), 'a');
  writeFileSync(join(outside, 'secret'), 's');
  symlinkSync(outside, join(work, 'out'), 'junction');

  /** vscode's stat, answered from the real disk. */
  const realStat = ({ fsPath }: { fsPath: string }) => {
    try {
      const link = lstatSync(fsPath).isSymbolicLink();
      const info = statSync(fsPath);
      const type = (info.isDirectory() ? 2 : 1) | (link ? 64 : 0);
      return Promise.resolve({ type, size: info.size });
    } catch {
      return missing();
    }
  };
  const run = (requested: string) =>
    confine(files, work, requested, { platform: process.platform });

  beforeEach(() => {
    api.stat.mockImplementation(realStat);
  });

  it('allows an ordinary file', async () => {
    await expect(run('a.ts')).resolves.toMatchObject({ relative: 'a.ts' });
  });

  it.each(['out/secret', 'out/new-file', '../outside/secret'])(
    'denies %s',
    async (requested) => {
      await expect(run(requested)).rejects.toMatchObject({ name: 'PolicyDeniedError' });
    },
  );
});
