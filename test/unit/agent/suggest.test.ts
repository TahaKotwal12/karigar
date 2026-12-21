import { describe, expect, it } from 'vitest';
import { indexFiles, rankFiles } from '../../../src/core/agent/suggest';
import { setup } from '../tools/setup';

describe('indexFiles', () => {
  it('lists files and folders, top level first, leaving out ignored ones', async () => {
    const { context } = setup({
      '.gitignore': 'secret-dir/\n',
      'a.ts': '',
      'src/b.ts': '',
      'src/deep/c.ts': '',
      'node_modules/x/index.js': '',
      'secret-dir/k.txt': '',
    });

    const found = await indexFiles(context);

    expect(found).toEqual([
      '.gitignore',
      'a.ts',
      'src/',
      'src/b.ts',
      'src/deep/',
      'src/deep/c.ts',
    ]);
  });

  it('never offers files that hold secrets', async () => {
    const { context } = setup({
      '.env': 'K=1',
      '.env.local': 'K=1',
      'config/.env': 'K=1',
    });

    const found = await indexFiles(context);

    expect(found.join()).not.toContain('.env');
  });

  it('stops after a few thousand entries so a huge project stays quick', async () => {
    const many = Object.fromEntries(
      Array.from({ length: 6000 }, (_, i) => [`f${i}.txt`, '']),
    );
    const { context } = setup(many);

    expect((await indexFiles(context)).length).toBeLessThanOrEqual(5000);
  });

  it('skips names with line breaks, which could fake extra entries', async () => {
    const { context } = setup({ 'a\nb.txt': '', 'ok.txt': '' });

    expect(await indexFiles(context)).toEqual(['ok.txt']);
  });

  it('stops when the signal aborts', async () => {
    const { context } = setup({ 'a.ts': '' });
    const stopped = { ...context, signal: AbortSignal.abort() };

    await expect(indexFiles(stopped)).rejects.toThrow();
  });
});

describe('rankFiles', () => {
  const files = [
    'README.md',
    'src/',
    'src/app.ts',
    'src/util/apple.ts',
    'docs/approach.md',
    'test/app.test.ts',
  ];

  it('puts names that start with the text first, shorter paths before longer', () => {
    expect(rankFiles(files, 'app', 10)).toEqual([
      'src/app.ts',
      'docs/approach.md',
      'test/app.test.ts',
      'src/util/apple.ts',
    ]);
    expect(rankFiles(['x/mapper.ts', 'x/app.ts'], 'app', 5)).toEqual([
      'x/app.ts',
      'x/mapper.ts',
    ]);
  });

  it('finds a file by part of its folder too', () => {
    expect(rankFiles(files, 'util', 10)).toEqual(['src/util/apple.ts']);
  });

  it('ignores case, and matches letters in order as a last resort', () => {
    expect(rankFiles(files, 'README', 10)).toEqual(['README.md']);
    expect(rankFiles(files, 'rdm', 10)).toEqual(['README.md']);
  });

  it('returns the first entries for an empty query, and respects the limit', () => {
    expect(rankFiles(files, '', 2)).toEqual(['README.md', 'src/']);
    expect(rankFiles(files, 'a', 1)).toHaveLength(1);
  });

  it('returns nothing when nothing matches', () => {
    expect(rankFiles(files, 'zzz', 10)).toEqual([]);
  });
});
