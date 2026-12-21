import { describe, expect, it } from 'vitest';
import { loadIgnore, needsApprovalToRead } from '../../../src/core/safety/ignore';
import { canWrite, guardWrite } from '../../../src/core/safety/writeGuard';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';

describe('ignore', () => {
  const fs = new InMemoryFileSystem({
    '/w/.gitignore': 'secret.txt\n*.log\nout/\n!node_modules\n',
    '/w/.karigarignore': 'private/\n!keep.log\n',
  });

  it.each([
    ['.git/config', true],
    ['node_modules/x/index.js', true],
    ['a/node_modules/x', true],
    ['dist/a.js', true],
    ['build/a', true],
    ['.venv/lib', true],
    ['a/__pycache__/x.pyc', true],
    ['.karigar/runs/1', true],
    ['.karigar/rules.md', false],
    ['secret.txt', true],
    ['x/y.log', true],
    ['keep.log', false],
    ['out/a', true],
    ['private/a', true],
    ['src\\a.log', true],
    ['./secret.txt', true],
    ['src/a.ts', false],
    ['', false],
    ['../x', true],
    ['/abs', true],
    ['NODE_MODULES/x', true],
  ])('%s is ignored: %s', async (path, expected) => {
    const rules = await loadIgnore(fs, '/w');

    expect(rules.isIgnored(path)).toBe(expected);
  });

  it('knows a folder from a file', async () => {
    const rules = await loadIgnore(fs, '/w');

    expect(rules.isIgnored('out', true)).toBe(true);
    expect(rules.isIgnored('out')).toBe(false);
  });

  it('still applies the built-ins without ignore files', async () => {
    const rules = await loadIgnore(new InMemoryFileSystem(), '/w');

    expect(rules.isIgnored('node_modules/a')).toBe(true);
    expect(rules.isIgnored('a')).toBe(false);
  });

  it('passes on errors other than a missing file', async () => {
    const broken = new InMemoryFileSystem({ '/w/.gitignore/x': '' });

    await expect(loadIgnore(broken, '/w')).rejects.toThrow();
  });

  it.each([
    ['.env', true],
    ['a/.env.local', true],
    ['.ENV', true],
    ['prod.env', true],
    ['.envrc', true],
    ['env.ts', false],
    ['a/.environment/readme', false],
  ])('%s needs approval to read: %s', (path, expected) => {
    expect(needsApprovalToRead(path)).toBe(expected);
  });
});

describe('writeGuard', () => {
  it.each([
    ['developer', 'src/a.ts', true],
    ['developer', 'test/a.ts', false],
    ['developer', 'src/a.test.ts', false],
    ['developer', 'SRC/A.TEST.TS', false],
    ['developer', 'pkg/__tests__/a.js', false],
    ['developer', 'test_a.py', false],
    ['tester', 'test/a.ts', true],
    ['tester', 'a/b.spec.js', true],
    ['tester', 'src/a.ts', false],
    ['agent', 'test/a.ts', true],
    ['agent', 'src/a.ts', true],
    ['planner', 'src/a.ts', false],
    ['architect', 'test/a.ts', false],
    ['reviewer', 'notes.md', false],
    ['summarizer', 'notes.md', false],
    ['nobody', 'notes.md', false],
    ['agent', '.git/config', false],
    ['agent', 'sub/.GIT/hooks/x', false],
    ['agent', '.karigar/state.json', false],
    ['agent', 'node_modules/x', false],
    ['tester', 'node_modules/x/a.test.js', false],
    ['agent', '.env', false],
    ['agent', 'a/.env.production', false],
    ['agent', '../x', false],
    ['agent', 'a/../../x', false],
    ['agent', '/etc/passwd', false],
    ['agent', 'C:/x', false],
    ['agent', '', false],
    ['agent', '.gitignore', true],
  ])('%s writing %s: %s', (role, path, allowed) => {
    const result = canWrite(role, path);

    expect(result.allow).toBe(allowed);
    if (!result.allow) expect(result.reason).toBeTruthy();
  });

  it('uses the test folders the user configured', () => {
    const globs = ['checks/**'];

    expect(canWrite('developer', 'checks/a', globs).allow).toBe(false);
    expect(canWrite('developer', 'test/a', globs).allow).toBe(true);
  });

  it('checks both the asked and the real path of a link', () => {
    const link = { requested: 'src/x.ts', relative: 'test/x.ts' };

    expect(guardWrite('developer', link).allow).toBe(false);
    expect(guardWrite('developer', { requested: '.env', relative: 'a' }).allow).toBe(
      false,
    );
    expect(guardWrite('developer', { requested: 'a', relative: 'a' }).allow).toBe(true);
  });
});

describe('ignore odd paths', () => {
  it('treats "." and an empty file name sensibly', async () => {
    const rules = await loadIgnore(new InMemoryFileSystem(), '/w');

    expect(rules.isIgnored('.')).toBe(false);
    expect(rules.isIgnored('src/', true)).toBe(false);
    expect(needsApprovalToRead('')).toBe(false);
  });
});
