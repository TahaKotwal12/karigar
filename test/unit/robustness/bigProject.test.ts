import { describe, expect, it } from 'vitest';
import { survey, DEFAULT_LIMITS } from '../../../src/core/checkpoints/guards';
import type { Repo } from '../../../src/core/checkpoints/repo';
import type { FileSystemPort } from '../../../src/core/ports';
import { setup } from '../tools/setup';

const HUGE = 100_000;
const names = Array.from({ length: HUGE }, (_, i) => `f${String(i).padStart(6, '0')}.ts`);
const project = () => setup(Object.fromEntries(names.map((name) => [name, 'x\n'])));

describe('a project with 100,000 files', () => {
  it('lists only the first 500 entries and says so', async () => {
    const { run } = project();

    const result = await run('list_files', {});

    const lines = result.content.split('\n');
    expect(lines).toHaveLength(501);
    expect(lines.at(-1)).toContain('first 500');
  });

  it('stops a search after 20,000 files and says so', async () => {
    const { context, run, fs } = project();
    // A frozen clock: this is about the file count, not the speed of the machine.
    context.now = () => 0;
    let read = 0;
    const readFile = fs.readFile.bind(fs);
    fs.readFile = (path) => {
      if (path.endsWith('.ts')) read++;
      return readFile(path);
    };

    const result = await run('search_files', { pattern: 'not there' });

    expect(result.content).toContain('stopped early');
    expect(read).toBeLessThanOrEqual(20_000);
  });

  it('turns checkpoints down without looking at a single file', async () => {
    let looked = 0;
    const repo = { root: '/ws', files: async () => names } as unknown as Repo;
    const fs = { stat: async () => void looked++ } as unknown as FileSystemPort;

    const found = await survey(repo, fs, DEFAULT_LIMITS, true);

    expect(found.tooBig).toContain('more than 20000 files');
    expect(looked).toBe(0);
  });
});
