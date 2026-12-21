import { describe, expect, it } from 'vitest';
import type { Problem } from '../../../src/core/ports';
import { problemsTool } from '../../../src/core/tools/getProblems';
import { setup } from './setup';

const problem = (path: string, extra: Partial<Problem> = {}): Problem => ({
  path: `/ws/${path}`,
  line: 3,
  column: 5,
  severity: 'error',
  message: 'x is not defined',
  ...extra,
});

function run(
  problems: Problem[],
  input: unknown = {},
  files: Record<string, string> = {},
) {
  const all = Object.fromEntries(
    ['a.ts', 'src/b.ts', '.env', 'hidden.ts'].map((f) => [f, 'x']),
  );
  const made = setup({ ...all, ...files });
  made.registry.register(problemsTool({ list: async () => problems }));
  return made.run('get_problems', input);
}

describe('tools/getProblems', () => {
  it('lists each problem with its place, kind and source when there are some', async () => {
    const outcome = await run([problem('a.ts', { source: 'ts' })]);
    expect(outcome).toMatchObject({ ok: true });
    expect(outcome.content).toContain('a.ts:3:5 error: x is not defined (ts)');
  });

  it('puts errors before warnings and keeps each message on one line', async () => {
    const outcome = await run([
      problem('a.ts', { severity: 'warning', message: 'unused' }),
      problem('src/b.ts', { message: 'first\nsecond' }),
    ]);
    const lines = outcome.content.split('\n');
    expect(lines[0]).toContain('src/b.ts:3:5 error: first second');
    expect(lines[1]).toContain('a.ts:3:5 warning: unused');
  });

  it('shows only the asked file or folder when a path is given', async () => {
    const both = [problem('a.ts'), problem('src/b.ts')];
    expect((await run(both, { path: 'src' })).content).not.toContain('a.ts:');
    expect((await run(both, { path: 'a.ts' })).content).not.toContain('src/b.ts');
  });

  it('leaves out files outside the folder and files that are ignored or secret', async () => {
    const outcome = await run(
      [
        { ...problem('a.ts'), path: '/elsewhere/c.ts' },
        problem('.env', { message: 'TOKEN=abc' }),
        problem('hidden.ts'),
      ],
      {},
      { '.karigarignore': 'hidden.ts\n' },
    );
    expect(outcome.content).toContain('no errors or warnings');
    expect(outcome.content).not.toContain('TOKEN');
  });

  it('says it only knows checked files when there is nothing', async () => {
    const outcome = await run([]);
    expect(outcome.ok).toBe(true);
    expect(outcome.content).toContain('often just the open ones');
  });

  it('stops after a hundred and says how many there were', async () => {
    const many = Array.from({ length: 130 }, (_, i) => problem('a.ts', { line: i + 1 }));
    const outcome = await run(many);
    expect(outcome.content.split('\n')).toHaveLength(101);
    expect(outcome.content).toContain('130');
  });

  it('is offered to Ask because it only reads', async () => {
    const made = setup();
    made.registry.register(problemsTool({ list: async () => [] }));
    expect(made.registry.toolsFor('ask').map((t) => t.name)).toContain('get_problems');
  });
});

describe('tools/getProblems with a path', () => {
  it('does not claim there are no errors when they are elsewhere', async () => {
    const outcome = await run([problem('a.ts')], { path: 'src' });
    expect(outcome.content).toContain('Nothing is reported under "src"');
    expect(outcome.content).toContain('1 elsewhere');
  });
});
