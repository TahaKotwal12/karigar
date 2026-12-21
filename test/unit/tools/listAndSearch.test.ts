import { describe, expect, it } from 'vitest';
import { numbered, setup } from './setup';

const project = {
  '.gitignore': '*.log',
  '.karigarignore': 'private/',
  'a.log': 'needle',
  'private/p.ts': 'needle',
  'node_modules/m/i.js': 'needle',
  'README.md': 'hello',
  'src/a.ts': 'one\ntwo\nneedle here\nfour\nfive\nsix',
  'src/deep/b.js': 'needle',
};

describe('list_files', () => {
  it('lists one level, folders marked with a slash, ignored entries left out', async () => {
    const { run } = setup(project);
    const result = await run('list_files', { path: '.' });
    expect(result.content.split('\n')).toEqual([
      '.gitignore',
      '.karigarignore',
      'README.md',
      'src/',
    ]);
  });

  it('walks folders when recursive', async () => {
    const { run } = setup(project);
    const { content } = await run('list_files', { path: 'src', recursive: true });
    expect(content.split('\n')).toEqual(['src/a.ts', 'src/deep/', 'src/deep/b.js']);
  });

  it('honours depth', async () => {
    const { run } = setup(project);
    const { content } = await run('list_files', { recursive: true, depth: 2 });
    expect(content).toContain('src/deep/');
    expect(content).not.toContain('b.js');
  });

  it('stops at 500 entries with a note', async () => {
    const files = Object.fromEntries(
      Array.from({ length: 600 }, (_, i) => [`f${i}.txt`, '']),
    );
    const { run } = setup(files);
    const { content } = await run('list_files', {});
    expect(content.split('\n')).toHaveLength(501);
    expect(content).toContain('500 entries');
  });

  it('shows links but never walks into them', async () => {
    const { fs, run } = setup({ 'a.ts': '' });
    await fs.writeFile('/outside/key', new Uint8Array());
    fs.symlink('/ws/out', '/outside');
    const { content } = await run('list_files', { recursive: true });
    expect(content).toContain('out (link)');
    expect(content).not.toContain('key');
  });

  it.each([
    ['..', 'outside the workspace'],
    ['README.md', 'read_file'],
    ['nope', 'does not exist'],
    ['private', 'ignore'],
  ])('explains why %s cannot be listed', async (path, words) => {
    const { run } = setup(project);
    const result = await run('list_files', { path });
    expect(result.ok).toBe(false);
    expect(result.content).toContain(words);
  });

  it('says when a folder is empty', async () => {
    const { run } = setup();
    expect((await run('list_files', {})).content).toContain('empty');
  });
});

describe('search_files', () => {
  it('shows matches with two lines of context and skips ignored files', async () => {
    const { run } = setup(project);
    const { content } = await run('search_files', { pattern: 'needle' });
    expect(content).toContain(
      'src/a.ts\n  1 | one\n  2 | two\n> 3 | needle here\n  4 | four\n  5 | five',
    );
    expect(content).not.toContain('six');
    expect(content).toContain('src/deep/b.js');
    expect(content).not.toMatch(/a\.log|private|node_modules/);
  });

  it('treats the pattern as plain text unless regex is set', async () => {
    const { run } = setup({ 'a.txt': 'a.c\nabc' });
    const plain = await run('search_files', { pattern: 'a.c' });
    expect(plain.content).toContain('> 1 | a.c');
    expect(plain.content).not.toContain('> 2');
    const regex = await run('search_files', { pattern: 'a.c', regex: true });
    expect(regex.content).toContain('> 2 | abc');
  });

  it('filters by glob and folder', async () => {
    const { run } = setup(project);
    const byName = await run('search_files', { pattern: 'needle', glob: '*.js' });
    expect(byName.content).toContain('src/deep/b.js');
    expect(byName.content).not.toContain('a.ts');
    const byFolder = await run('search_files', { pattern: 'needle', path: 'src/deep' });
    expect(byFolder.content).not.toContain('a.ts');
  });

  it('stops at 100 matches with a note', async () => {
    const { run } = setup({ 'a.txt': numbered(300, 'needle') });
    const { content } = await run('search_files', { pattern: 'needle' });
    expect(content.match(/^> /gm)).toHaveLength(100);
    expect(content).toContain('first 100 matches');
  });

  it('skips binary, huge and env files', async () => {
    const { run, approval } = setup({
      'a.bin': 'needle\0',
      'big.txt': `needle${' '.repeat(2 * 1024 * 1024)}`,
      '.env': 'needle=1',
    });
    const { content } = await run('search_files', { pattern: 'needle' });
    expect(content).toContain('No matches');
    expect(content).toContain('1 file too large');
    expect(approval.requests).toEqual([]);
  });

  it('does not follow links out of the workspace', async () => {
    const { fs, run } = setup({ 'a.txt': 'x' });
    await fs.writeFile('/outside/k', new TextEncoder().encode('needle'));
    fs.symlink('/ws/out', '/outside');
    fs.symlink('/ws/k', '/outside/k');
    expect((await run('search_files', { pattern: 'needle' })).content).toContain(
      'No matches',
    );
  });

  it('shortens very long lines around nothing', async () => {
    const { run } = setup({ 'a.txt': `needle${'q'.repeat(5000)}` });
    const { content } = await run('search_files', { pattern: 'needle' });
    expect(content.length).toBeLessThan(600);
  });

  it('refuses a broken regular expression in plain words', async () => {
    const { run } = setup({ 'a.txt': 'x' });
    const result = await run('search_files', { pattern: '(', regex: true });
    expect(result.ok).toBe(false);
    expect(result.content).toContain('not a valid regular expression');
  });

  it('gives up on a pattern that would freeze the editor', async () => {
    const { run } = setup({ 'a.txt': `${'a'.repeat(60)}!` });
    const started = Date.now();
    const result = await run('search_files', { pattern: '^(a+)+$', regex: true });
    expect(Date.now() - started).toBeLessThan(5000);
    expect(result.ok).toBe(false);
    expect(result.content).toContain('too slow');
  });

  it('refuses a path outside the workspace', async () => {
    const { run } = setup();
    const result = await run('search_files', { pattern: 'x', path: '../..' });
    expect(result.content).toContain('outside the workspace');
  });

  it('stops when the task is aborted', async () => {
    const { registry, context } = setup({ 'a.txt': 'x' });
    const controller = new AbortController();
    controller.abort();
    const call = registry.execute('search_files', { pattern: 'x' }, 'agent', {
      ...context,
      signal: controller.signal,
    });
    await expect(call).rejects.toThrow('stopped');
  });
});
