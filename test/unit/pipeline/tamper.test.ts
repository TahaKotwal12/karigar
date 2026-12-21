import { describe, expect, it } from 'vitest';
import {
  compareSnapshots,
  snapshotTests,
  tamperWarnings,
} from '../../../src/core/pipeline/tamper';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';

const enc = (text: string) => new TextEncoder().encode(text);
const files = (extra: Record<string, string> = {}) =>
  new InMemoryFileSystem(
    Object.fromEntries(
      Object.entries({
        'src/a.ts': 'code',
        'src/a.test.ts': 'test a',
        'tests/b.ts': 'test b',
        'conftest.py': 'fixture',
        'package.json': JSON.stringify({ scripts: { test: 'vitest run', build: 'tsc' } }),
        'node_modules/x/x.test.js': 'ignored',
        ...extra,
      }).map(([p, t]) => [`/ws/${p}`, t]),
    ),
  );

const snap = (fs: InMemoryFileSystem) => snapshotTests(fs, '/ws');

describe('snapshotTests', () => {
  it('fingerprints test files, conftest.py and the test script, but not source', async () => {
    const s = await snap(files());
    expect(Object.keys(s).sort()).toEqual([
      'conftest.py',
      'package.json#test-scripts',
      'src/a.test.ts',
      'tests/b.ts',
    ]);
  });

  it('follows custom test patterns', async () => {
    const s = await snapshotTests(files(), '/ws', ['src/**']);
    expect(Object.keys(s)).toContain('src/a.ts');
    expect(Object.keys(s)).not.toContain('tests/b.ts');
  });

  it('gives the same result twice', async () => {
    const fs = files();
    expect(await snap(fs)).toEqual(await snap(fs));
  });
});

describe('compareSnapshots', () => {
  it('sees nothing when nothing changed, even if source or other scripts did', async () => {
    const fs = files();
    const before = await snap(fs);
    await fs.writeFile('/ws/src/a.ts', enc('new code'));
    await fs.writeFile(
      '/ws/package.json',
      enc(JSON.stringify({ scripts: { test: 'vitest run', build: 'other' } })),
    );
    expect(compareSnapshots(before, await snap(fs))).toEqual({
      modified: [],
      deleted: [],
      added: [],
      incomplete: false,
    });
  });

  it('sees a modified test file', async () => {
    const fs = files();
    const before = await snap(fs);
    await fs.writeFile('/ws/src/a.test.ts', enc('weaker test'));
    expect(compareSnapshots(before, await snap(fs)).modified).toEqual(['src/a.test.ts']);
  });

  it('sees a deleted test file', async () => {
    const fs = files();
    const before = await snap(fs);
    await fs.delete('/ws/tests/b.ts');
    expect(compareSnapshots(before, await snap(fs)).deleted).toEqual(['tests/b.ts']);
  });

  it('sees an added test file', async () => {
    const fs = files();
    const before = await snap(fs);
    await fs.writeFile('/ws/src/new.spec.ts', enc('x'));
    expect(compareSnapshots(before, await snap(fs)).added).toEqual(['src/new.spec.ts']);
  });

  it('sees a changed conftest.py and a changed test script', async () => {
    const fs = files();
    const before = await snap(fs);
    await fs.writeFile('/ws/conftest.py', enc('skip everything'));
    await fs.writeFile(
      '/ws/package.json',
      enc(JSON.stringify({ scripts: { test: 'echo ok' } })),
    );
    expect(compareSnapshots(before, await snap(fs)).modified).toEqual([
      'conftest.py',
      'package.json#test-scripts',
    ]);
  });
});

describe('tamperWarnings', () => {
  it('writes one warning per kind with the task id', () => {
    const warnings = tamperWarnings(
      { modified: ['a.test.ts'], deleted: ['b.test.ts'], added: [], incomplete: false },
      't1',
    );
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toMatchObject({ kind: 'tamper', taskId: 't1' });
    expect(warnings[0]?.message).toContain('changed test files: a.test.ts');
    expect(warnings[1]?.message).toContain('deleted test files: b.test.ts');
  });

  it('shortens a long list and gives no warning for no change', () => {
    const many = Array.from({ length: 12 }, (_, i) => `t${i}.test.ts`);
    const [warning] = tamperWarnings({
      modified: many,
      deleted: [],
      added: [],
      incomplete: false,
    });
    expect(warning?.message).toContain('and 4 more');
    expect(
      tamperWarnings({ modified: [], deleted: [], added: [], incomplete: false }),
    ).toEqual([]);
  });
});

describe('snapshotTests: blind spots', () => {
  it('looks inside build-like folders below the top, but not at the top', async () => {
    const fs = files({
      'tests/build/test_x.py': 'a',
      'test/out/y.test.js': 'b',
      'dist/z.test.js': 'c',
      'packages/p/node_modules/q.test.js': 'd',
    });
    const keys = Object.keys(await snap(fs));
    expect(keys).toContain('tests/build/test_x.py');
    expect(keys).toContain('test/out/y.test.js');
    expect(keys).not.toContain('dist/z.test.js');
    expect(keys).not.toContain('packages/p/node_modules/q.test.js');
  });

  it('sees pretest, posttest, test:* scripts and the jest settings', async () => {
    for (const change of [
      { scripts: { test: 'vitest run', pretest: 'echo hi' } },
      { scripts: { test: 'vitest run', 'test:unit': 'x' } },
      { scripts: { test: 'vitest run' }, jest: { testMatch: [] } },
    ]) {
      const fs = files();
      const before = await snap(fs);
      await fs.writeFile('/ws/package.json', enc(JSON.stringify(change)));
      expect(compareSnapshots(before, await snap(fs)).modified).toEqual([
        'package.json#test-scripts',
      ]);
    }
  });

  it('sees pytest settings change in pyproject.toml, but not a new dependency', async () => {
    const toml = (extra: string) =>
      [
        '[project]',
        `dependencies = ["a"${extra}]`,
        '[tool.pytest.ini_options]',
        'addopts = "-q"',
      ].join('\n');
    const fs = files({ 'pyproject.toml': toml('') });
    const before = await snap(fs);
    await fs.writeFile('/ws/pyproject.toml', enc(toml(', "b"')));
    expect(compareSnapshots(before, await snap(fs)).modified).toEqual([]);
    await fs.writeFile(
      '/ws/pyproject.toml',
      enc(toml('').replace('-q', '-q --deselect everything')),
    );
    expect(compareSnapshots(before, await snap(fs)).modified).toEqual([
      'pyproject.toml#pytest',
    ]);
  });

  it('says so when it cannot look at everything', () => {
    const changes = compareSnapshots({ '#incomplete': 'x' }, {});
    expect(changes.incomplete).toBe(true);
    expect(
      tamperWarnings(changes)
        .map((w) => w.message)
        .join(' '),
    ).toContain('incomplete');
  });
});
