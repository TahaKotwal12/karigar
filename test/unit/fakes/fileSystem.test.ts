import { describe, expect, it } from 'vitest';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';

const text = async (fs: InMemoryFileSystem, path: string) =>
  new TextDecoder().decode(await fs.readFile(path));
const bytes = (value: string) => new TextEncoder().encode(value);

describe('InMemoryFileSystem', () => {
  it('reads what was written and creates parent folders', async () => {
    const fs = new InMemoryFileSystem();

    await fs.writeFile('/w/a/b.txt', bytes('hi'));

    expect(await text(fs, '/w/a/b.txt')).toBe('hi');
    expect(await fs.stat('/w/a')).toMatchObject({ type: 'directory' });
    expect(await fs.readDirectory('/w')).toEqual([
      { name: 'a', type: 'directory', isSymlink: false },
    ]);
  });

  it('treats backslashes and dot segments as the same path', async () => {
    const fs = new InMemoryFileSystem({ '/w/a.txt': 'x' });

    expect(await text(fs, '\\w\\sub\\..\\a.txt')).toBe('x');
  });

  it('overwrites the target when renaming', async () => {
    const fs = new InMemoryFileSystem({ '/w/tmp': 'new', '/w/a': 'old' });

    await fs.rename('/w/tmp', '/w/a');

    expect(await text(fs, '/w/a')).toBe('new');
    expect(await fs.stat('/w/tmp')).toBeUndefined();
  });

  it('deletes a folder only when recursive is set', async () => {
    const fs = new InMemoryFileSystem({ '/w/d/a': 'x' });

    await expect(fs.delete('/w/d')).rejects.toMatchObject({ code: 'not_empty' });
    await fs.delete('/w/d', { recursive: true });

    expect(await fs.stat('/w/d/a')).toBeUndefined();
  });

  it('throws typed errors when a path is missing or the wrong kind', async () => {
    const fs = new InMemoryFileSystem({ '/w/d/a': 'x' });

    await expect(fs.readFile('/w/none')).rejects.toMatchObject({ code: 'not_found' });
    await expect(fs.readFile('/w/d')).rejects.toMatchObject({ code: 'is_directory' });
    await expect(fs.readDirectory('/w/d/a')).rejects.toMatchObject({
      code: 'not_directory',
    });
    await expect(fs.writeFile('/w/d/a/x', bytes(''))).rejects.toMatchObject({
      code: 'not_directory',
    });
  });

  it('follows symlinks and reports them', async () => {
    const fs = new InMemoryFileSystem({ '/outside/secret': 's' });
    fs.symlink('/w/link', '/outside');

    expect(await fs.realPath('/w/link/secret')).toBe('/outside/secret');
    expect(await text(fs, '/w/link/secret')).toBe('s');
    expect(await fs.stat('/w/link')).toMatchObject({ isSymlink: true });
  });
});

describe('InMemoryFileSystem like a real disk', () => {
  it('still reports a broken symlink', async () => {
    const fs = new InMemoryFileSystem({ '/w/a': 'x' });
    fs.symlink('/w/broken', '/outside/new');

    expect(await fs.stat('/w/broken')).toEqual({
      type: 'missing',
      size: 0,
      isSymlink: true,
    });
    expect(await fs.readDirectory('/w')).toContainEqual({
      name: 'broken',
      type: 'missing',
      isSymlink: true,
    });
  });

  it('writes outside through a broken symlink', async () => {
    const fs = new InMemoryFileSystem({ '/w/a': 'x' });
    fs.symlink('/w/broken', '/outside/new');

    await fs.writeFile('/w/broken', bytes('y'));

    expect(await text(fs, '/outside/new')).toBe('y');
  });

  it('resolves a relative symlink from the folder of the link', async () => {
    const fs = new InMemoryFileSystem({ '/w/real/f': 'x' });
    fs.symlink('/w/sub/link', '../real');

    expect(await fs.realPath('/w/sub/link/f')).toBe('/w/real/f');
  });

  it('deletes and renames through a symlinked folder', async () => {
    const fs = new InMemoryFileSystem({ '/out/a': '1', '/out/b': '2' });
    fs.symlink('/w/link', '/out');

    await fs.delete('/w/link/a');
    await fs.rename('/w/link/b', '/w/link/c');

    expect(await fs.stat('/out/a')).toBeUndefined();
    expect(await text(fs, '/out/c')).toBe('2');
  });

  it.each([
    ['/w/f', '/w/dir', 'is_directory'],
    ['/w/dir', '/w/f', 'not_directory'],
    ['/w/f', '/w/g/child', 'not_directory'],
    ['/w/dir', '/w/dir/inside', 'invalid_move'],
    ['/w/dir', '/w/full', 'not_empty'],
  ])('refuses to rename %s to %s and keeps the data', async (from, to, code) => {
    const fs = new InMemoryFileSystem({
      '/w/f': 'f',
      '/w/g': 'g',
      '/w/dir/x': 'x',
      '/w/full/y': 'y',
    });

    await expect(fs.rename(from, to)).rejects.toMatchObject({ code });

    expect(await text(fs, '/w/f')).toBe('f');
    expect(await text(fs, '/w/dir/x')).toBe('x');
  });

  it('keeps the file when renamed onto itself', async () => {
    const fs = new InMemoryFileSystem({ '/w/f': 'f' });

    await fs.rename('/w/f', '/w/f');

    expect(await text(fs, '/w/f')).toBe('f');
  });

  it('appends to a file and creates it when missing', async () => {
    const fs = new InMemoryFileSystem();

    await fs.appendFile('/w/log', bytes('a'));
    await fs.appendFile('/w/log', bytes('b'));

    expect(await text(fs, '/w/log')).toBe('ab');
  });
});
