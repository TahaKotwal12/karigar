import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const pkg = JSON.parse(read('package.json')) as {
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};
const ci = read('.github/workflows/ci.yml');
const deps = read('docs/DEPENDENCIES.md');

const ALLOWED = /^(MIT|Apache-2\.0|BSD-[23]-Clause|ISC)$/;

/** CLAUDE.md allows permissive licenses. "A OR B" is fine if one side is allowed; "A AND B" needs both. */
const permissive = (license: string): boolean => {
  if (/ AND /.test(license)) {
    return license
      .replace(/[()]/g, '')
      .split(' AND ')
      .every((part) => permissive(part.trim()));
  }
  return license
    .replace(/[()]/g, '')
    .split(' OR ')
    .some((part) => ALLOWED.test(part.trim()));
};

/** The table row of a package in DEPENDENCIES.md: [name, version, license]. */
function row(name: string): string[] | undefined {
  const line = deps.split('\n').find((l) => l.startsWith(`| ${name} |`));
  return line
    ?.split('|')
    .slice(1, -1)
    .map((cell) => cell.trim());
}

describe('supply chain: dependencies', () => {
  const all = [...Object.keys(pkg.dependencies), ...Object.keys(pkg.devDependencies)];

  it.each(all)('lists %s in docs/DEPENDENCIES.md with its installed version', (name) => {
    const found = row(name);
    expect(found, `${name} is missing from docs/DEPENDENCIES.md`).toBeDefined();
    const installed = (
      JSON.parse(read(`node_modules/${name}/package.json`)) as { version: string }
    ).version;
    expect(found?.[1]).toBe(installed);
  });

  it.each(all)(
    '%s has a permissive license in the list and in its own package.json',
    (name) => {
      const listed = row(name)?.[2] ?? '';
      expect(permissive(listed), `${name}: ${listed}`).toBe(true);
      const own = JSON.parse(read(`node_modules/${name}/package.json`)) as {
        license?: string;
      };
      expect(permissive(own.license ?? '')).toBe(true);
      expect(listed).toBe(own.license);
    },
  );

  it('has a lock file, and no install scripts of our own', () => {
    expect(existsSync('package-lock.json')).toBe(true);
    for (const script of ['preinstall', 'install', 'postinstall']) {
      expect(pkg.scripts[script]).toBeUndefined();
    }
  });

  it('does not list anything in DEPENDENCIES.md that package.json does not have', () => {
    const listed = deps
      .split('\n')
      .filter((l) => /^\| [@a-z]/.test(l) && !l.startsWith('| Package'))
      .map((l) => l.split('|')[1]?.trim() ?? '');
    for (const name of listed) expect(all).toContain(name);
  });
});

describe('supply chain: the license check itself', () => {
  it.each([
    ['MIT', true],
    ['(MPL-2.0 OR Apache-2.0)', true],
    ['MIT OR GPL-3.0', true],
    ['GPL-3.0 AND MIT', false],
    ['GPL-3.0', false],
    ['SEE LICENSE IN LICENSE.txt', false],
    ['', false],
  ])('%s -> %s', (license, expected) => {
    expect(permissive(license)).toBe(expected);
  });
});

describe('supply chain: CI', () => {
  it('audits what we ship (any level) and the build tools (high and above), once, in its own job', () => {
    const audit = ci.slice(ci.indexOf('\n  audit:'));
    expect(audit).toMatch(/run: npm audit --omit=dev\s*$/m);
    expect(audit).toMatch(/run: npm audit --audit-level=high\s*$/m);
    // Not inside the Node matrix job, where it would run twice.
    const check = ci.slice(ci.indexOf('\n  check:'), ci.indexOf('\n  audit:'));
    expect(check).not.toContain('npm audit');
    expect(audit).not.toContain('matrix');
  });

  it('installs from the lock file and still runs lint, typecheck, tests and build', () => {
    for (const step of [
      'npm ci',
      'npm run lint',
      'npm run typecheck',
      'npm test',
      'npm run build',
    ]) {
      expect(ci).toContain(`run: ${step}`);
    }
  });

  it('pins every GitHub Action to a commit, and gives the job read-only rights', () => {
    const uses = [...ci.matchAll(/uses: (\S+)/g)].map((m) => m[1] ?? '');
    expect(uses.length).toBeGreaterThan(0);
    for (const action of uses) expect(action).toMatch(/@[0-9a-f]{40}$/);
    expect(ci).toMatch(/permissions:\n {2}contents: read/);
  });
});

describe('security documents', () => {
  it('has a root SECURITY.md with private reporting and supported versions', () => {
    const text = read('SECURITY.md');
    expect(text).toMatch(/Report a vulnerability/i);
    expect(text).toMatch(/do \*\*not\*\* open a public issue/i);
    expect(text).toMatch(/Supported versions/i);
  });

  it('has a threat model that names who is not trusted and the main attacks', () => {
    const text = read('docs/THREAT_MODEL.md');
    for (const word of [
      'prompt injection',
      'Untrusted folder',
      'Script inside the chat screen',
    ]) {
      expect(text.toLowerCase()).toContain(word.toLowerCase());
    }
  });
});
