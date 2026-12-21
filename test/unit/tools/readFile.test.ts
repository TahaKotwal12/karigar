import { describe, expect, it } from 'vitest';
import { numbered, setup } from './setup';

describe('read_file', () => {
  it('numbers the lines', async () => {
    const { run } = setup({ 'a.ts': 'one\r\ntwo\n' });
    expect(await run('read_file', { path: 'a.ts' })).toEqual({
      ok: true,
      content: '1 | one\n2 | two',
    });
  });

  it('reads only the asked range', async () => {
    const { run } = setup({ 'a.txt': numbered(10) });
    const result = await run('read_file', { path: 'a.txt', startLine: 3, endLine: 4 });
    expect(result.content).toContain('3 | line 3\n4 | line 4');
    expect(result.content).not.toContain('line 5');
  });

  it('stops at 2000 lines and says how to get more', async () => {
    const { run } = setup({ 'a.txt': numbered(2500) });
    const result = await run('read_file', { path: 'a.txt' });
    expect(result.content).toContain('2000 | line 2000');
    expect(result.content).not.toContain('line 2001');
    expect(result.content).toContain('truncated');
    expect(result.content).toContain('startLine=2001');
  });

  it('stops at 100 KB', async () => {
    const { run } = setup({ 'a.txt': numbered(1500, 'x'.repeat(200)) });
    const result = await run('read_file', { path: 'a.txt' });
    expect(result.content.length).toBeLessThan(103_000);
    expect(result.content).toContain('truncated');
  });

  it('cuts one enormous line', async () => {
    const { run } = setup({ 'a.min.js': 'y'.repeat(500_000) });
    const result = await run('read_file', { path: 'a.min.js' });
    expect(result.ok).toBe(true);
    expect(result.content.length).toBeLessThan(103_000);
    expect(result.content).toContain('line 1 is too long');
  });

  it('refuses a huge file', async () => {
    const { run } = setup({ 'big.log': 'z'.repeat(10 * 1024 * 1024 + 1) });
    const result = await run('read_file', { path: 'big.log' });
    expect(result.ok).toBe(false);
    expect(result.content).toContain('search_files');
  });

  it('refuses a binary file', async () => {
    const { run } = setup({ 'a.bin': 'ab\0cd' });
    const result = await run('read_file', { path: 'a.bin' });
    expect(result.ok).toBe(false);
    expect(result.content).toContain('binary');
  });

  it('says when a file is empty', async () => {
    const { run } = setup({ 'a.txt': '' });
    expect((await run('read_file', { path: 'a.txt' })).content).toContain('empty');
  });

  it.each([
    [{ path: 'nope.ts' }, 'list_files'],
    [{ path: 'src' }, 'folder'],
    [{ path: '../secret' }, 'outside the workspace'],
    [{ path: '/etc/passwd' }, 'outside the workspace'],
    [{ path: 'src/a.ts', startLine: 50 }, 'has 1 line'],
    [{ path: 'src/a.ts', startLine: 2, endLine: 1 }, 'endLine'],
  ])('explains what is wrong with %j', async (input, words) => {
    const { run } = setup({ 'src/a.ts': 'x' });
    const result = await run('read_file', input);
    expect(result.ok).toBe(false);
    expect(result.content).toContain(words);
  });

  it('refuses a link that leaves the workspace', async () => {
    const { fs, run } = setup({ 'a.ts': 'x' });
    await fs.writeFile('/outside/key', new TextEncoder().encode('TOPSECRET'));
    fs.symlink('/ws/link', '/outside/key');
    const result = await run('read_file', { path: 'link' });
    expect(result.ok).toBe(false);
    expect(result.content).not.toContain('TOPSECRET');
  });

  it.each(['node_modules/x/i.js', 'secret.txt', 'private/a.ts'])(
    'refuses the ignored file %s',
    async (path) => {
      const { run } = setup({
        '.gitignore': 'secret.txt',
        '.karigarignore': 'private/',
        [path]: 'hidden',
      });
      const result = await run('read_file', { path });
      expect(result.ok).toBe(false);
      expect(result.content).toContain('ignore');
    },
  );

  it('refuses a link that leads to an ignored file', async () => {
    const { fs, run } = setup({ '.gitignore': 'secret.txt', 'secret.txt': 'hidden' });
    fs.symlink('/ws/alias', '/ws/secret.txt');
    expect((await run('read_file', { path: 'alias' })).ok).toBe(false);
  });

  it('reads an env file only after the user says yes', async () => {
    const { run, approval } = setup({ '.env': 'A=1' }, [{ approved: true }]);
    expect((await run('read_file', { path: '.env' })).content).toBe('1 | A=1');
    expect(approval.requests[0]).toMatchObject({ kind: 'read', path: '.env' });
  });

  it('does not read an env file when the user says no', async () => {
    const { fs, run } = setup({ '.env': 'A=1' }, [{ approved: false }]);
    fs.symlink('/ws/settings', '/ws/.env');
    const result = await run('read_file', { path: 'settings' });
    expect(result.ok).toBe(false);
    expect(result.content).not.toContain('A=1');
  });
});
