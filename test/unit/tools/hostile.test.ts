// Cases from the T10 review.
import { describe, expect, it } from 'vitest';
import { FileSystemError } from '../../../src/core/errors';
import { setup } from './setup';

describe('search_files against hostile input', () => {
  it('gives up on a file filter that would freeze the editor', async () => {
    const { run } = setup({ [`${'a'.repeat(60)}.txt`]: 'x' });
    const started = Date.now();
    const result = await run('search_files', {
      pattern: 'x',
      glob: '*a*a*a*a*a*a*a*a*a*a*b',
    });
    expect(Date.now() - started).toBeLessThan(5000);
    expect(result.ok).toBe(false);
    expect(result.content).toContain('too slow');
  });

  it('stops a whole search that takes too long, keeping what it found', async () => {
    const { registry, context } = setup({ 'a.txt': 'x', 'b.txt': 'x', 'c.txt': 'x' });
    let time = 0;
    const result = await registry.execute('search_files', { pattern: 'x' }, 'agent', {
      ...context,
      now: () => (time += 4000),
    });
    expect(result.ok).toBe(true);
    expect(result.content).toContain('a.txt');
    expect(result.content).not.toContain('c.txt');
    expect(result.content).toContain('took too long');
  });

  it('stops walking an enormous tree even when no name matches', async () => {
    const files = Object.fromEntries(
      Array.from({ length: 20_001 }, (_, i) => [`f${i}`, '']),
    );
    const { run, context } = setup(files);
    // A busy machine must not hit the time limit before the file limit.
    context.now = () => 0;
    const result = await run('search_files', { pattern: 'x', glob: '*.nothing' });
    expect(result.content).toContain('search a subfolder');
    // Slow only when many test files run at once (building 20,000 files); alone it takes seconds.
  }, 120_000);

  it.each([
    ['.env', 'read_file'],
    ['a.bin', 'binary'],
    ['big.txt', 'too large'],
  ])('says why the single file %s was not searched', async (path, words) => {
    const { run } = setup({
      '.env': 'x',
      'a.bin': 'x\0',
      'big.txt': 'x'.repeat(2 * 1024 * 1024 + 1),
    });
    const result = await run('search_files', { pattern: 'x', path });
    expect(result.ok).toBe(false);
    expect(result.content).toContain(words);
  });

  it('mentions env files it left out', async () => {
    const { run } = setup({ '.env': 'x' });
    const { content } = await run('search_files', { pattern: 'x' });
    expect(content).toContain('.env files were not searched');
  });

  it('matches a glob with a slash from the searched folder', async () => {
    const { run } = setup({ 'src/deep/b.js': 'x' });
    const { content } = await run('search_files', {
      pattern: 'x',
      path: 'src',
      glob: 'deep/*.js',
    });
    expect(content).toContain('src/deep/b.js');
  });
});

describe('unreadable files and folders', () => {
  const locked = () => {
    const made = setup({ 'ok.txt': 'x', 'no.txt': 'x', 'shut/s.txt': 'x' });
    const { fs } = made;
    const read = fs.readFile.bind(fs);
    const list = fs.readDirectory.bind(fs);
    const refuse = (path: string) => new FileSystemError('unavailable', path);
    fs.readFile = async (path) => {
      if (path.endsWith('no.txt')) throw refuse(path);
      return read(path);
    };
    fs.readDirectory = async (path) => {
      if (path.endsWith('shut')) throw refuse(path);
      return list(path);
    };
    return made;
  };

  it('are skipped and counted by search_files', async () => {
    const { content } = await locked().run('search_files', { pattern: 'x' });
    expect(content).toContain('ok.txt');
    expect(content).toContain('2 files or folders could not be opened');
  });

  it('are counted by list_files', async () => {
    const { content } = await locked().run('list_files', { recursive: true });
    expect(content).toContain('1 folder could not be opened');
  });

  it('are explained by read_file', async () => {
    const result = await locked().run('read_file', { path: 'no.txt' });
    expect(result.ok).toBe(false);
    expect(result.content).toContain('cannot be opened');
  });
});

describe('read_file byte limit', () => {
  it('counts bytes, not letters, when cutting one long line', async () => {
    const { run } = setup({ 'a.txt': '漢'.repeat(200_000) });
    const { content } = await run('read_file', { path: 'a.txt' });
    expect(new TextEncoder().encode(content).length).toBeLessThan(103_000);
  });
});

describe('search_files with a regular expression', () => {
  it('searches more than one file', async () => {
    const { run } = setup({ 'a.txt': 'abc', 'b.txt': 'abc' });
    const { content } = await run('search_files', { pattern: 'a.c', regex: true });
    expect(content).toContain('a.txt');
    expect(content).toContain('b.txt');
  });
});
