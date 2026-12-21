import { describe, expect, it } from 'vitest';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';
import { numbered, setup } from '../tools/setup';

const OVER_10_MB = 'z'.repeat(10 * 1024 * 1024 + 1);
const BINARY = 'PNG\u0000\u0001\u0002';

const text = async (world: ReturnType<typeof setup>, path: string) =>
  new TextDecoder().decode(await world.fs.readFile(`/ws/${path}`));

describe('giant files', () => {
  it.each([
    ['edit_file', { path: 'big.log', edits: [{ search: 'z', replace: 'y' }] }],
    ['write_file', { path: 'big.log', content: 'small' }],
  ])('are not changed by %s', async (tool, input) => {
    const world = setup({ 'big.log': OVER_10_MB });

    const result = await world.run(tool, input);

    expect(result.content).toContain('too large to change');
    expect(world.approval.requests).toHaveLength(0);
  });
});

describe('binary files', () => {
  it.each([
    ['edit_file', { path: 'logo.png', edits: [{ search: 'PNG', replace: 'GIF' }] }],
    ['write_file', { path: 'logo.png', content: 'text' }],
  ])('are not changed by %s', async (tool, input) => {
    const world = setup({ 'logo.png': BINARY });

    const result = await world.run(tool, input);

    expect(result.content).toContain('binary');
    expect(await text(world, 'logo.png')).toBe(BINARY);
  });
});

describe('very long lines', () => {
  const long = `${'a,'.repeat(500_000)}needle${',b'.repeat(500_000)}`;

  it('can still be edited', async () => {
    const world = setup({ 'min.js': long }, [{ approved: true }]);

    const result = await world.run('edit_file', {
      path: 'min.js',
      edits: [{ search: 'needle', replace: 'thread' }],
    });

    expect(result.ok).toBe(true);
    expect(await text(world, 'min.js')).toContain('thread');
  });

  it('are shown only in part by search_files', async () => {
    const world = setup({ 'min.js': long, 'other.txt': numbered(3) });

    const result = await world.run('search_files', { pattern: 'a,a,' });

    expect(result.content).toContain('min.js');
    expect(result.content.length).toBeLessThan(1_000);
  });
});

describe('Windows paths', () => {
  /** The same tools, in a folder written the Windows way. */
  const windows = () => {
    const world = setup({}, [{ approved: true }]);
    const fs = new InMemoryFileSystem({
      'C:/ws/src/app.ts': 'const a = 1;\n',
      // Real files outside, so a refusal cannot be "there is no such file".
      'C:/outside.txt': 'private',
      'C:/Windows/win.ini': 'private',
    });
    Object.assign(world.context, { fs, root: 'C:\\ws', platform: 'win32' });
    return { ...world, fs };
  };

  it('accepts backslashes for reading and editing', async () => {
    const world = windows();

    const read = await world.run('read_file', { path: 'src\\app.ts' });
    const edit = await world.run('edit_file', {
      path: 'src\\app.ts',
      edits: [{ search: '1', replace: '2' }],
    });

    expect(read.content).toContain('const a = 1;');
    expect(edit.ok).toBe(true);
    const saved = await world.fs.readFile('C:/ws/src/app.ts');
    expect(new TextDecoder().decode(saved)).toBe('const a = 2;\n');
  });

  it.each(['..\\outside.txt', 'src\\..\\..\\outside.txt', 'C:\\Windows\\win.ini'])(
    'refuses to leave the folder through %s',
    async (path) => {
      const result = await windows().run('read_file', { path });

      expect(result.ok).toBe(false);
      expect(result.content).toContain('outside the workspace');
    },
  );

  it('keeps CRLF line endings when it edits', async () => {
    const world = setup({ 'a.txt': 'one\r\ntwo\r\n' }, [{ approved: true }]);

    await world.run('edit_file', {
      path: 'a.txt',
      edits: [{ search: 'two', replace: '2' }],
    });

    expect(await text(world, 'a.txt')).toBe('one\r\n2\r\n');
  });
});
