/** Who may change which files. Paths are workspace-relative, from confinement. */
import picomatch from 'picomatch';
import { DEFAULT_SAFETY } from '../config';
import { needsApprovalToRead } from './ignore';

export type WriteDecision = { allow: true } | { allow: false; reason: string };

const SENSITIVE = picomatch(
  [
    '**/{.vscode,.husky,.github,.devcontainer}/**',
    '**/{.npmrc,.yarnrc,.yarnrc.yml,pytest.ini,tox.ini,Cargo.toml}',
    '**/{package.json,Makefile,conftest.py,pyproject.toml,setup.py,build.rs}',
    '**/*.config.{js,cjs,mjs,ts,cts,mts}',
    '**/*.{cmd,bat,com,exe,ps1}',
    // What Karigar may not look at, and standing instructions for later chats.
    '**/{.gitignore,.karigarignore,.karigarrules,KARIGAR.md,AGENTS.md,CLAUDE.md}',
  ],
  { dot: true, nocase: true },
);

const no = (reason: string): WriteDecision => ({ allow: false, reason });
const PROTECTED_FOLDERS = new Set(['.git', '.karigar', 'node_modules']);

/**
 * `agent` is the single agent of Act mode. Unknown roles and read-only roles get
 * nothing. Matching ignores letter case, which only makes the guard stricter.
 */
export function canWrite(
  role: string,
  path: string,
  testGlobs: readonly string[] = DEFAULT_SAFETY.testPathGlobs,
): WriteDecision {
  const clean = path.replaceAll('\\', '/').replace(/^(\.\/)+/, '');
  const parts = clean.split('/');
  if (!clean || /^(\/|[A-Za-z]:)/.test(clean) || parts.includes('..')) {
    return no('Only files inside the workspace can be written.');
  }
  const folder = parts.find((part) => PROTECTED_FOLDERS.has(part.toLowerCase()));
  if (folder) return no(`Files in ${folder} are managed by tools, not by the agent.`);
  if (needsApprovalToRead(clean)) return no('Environment files hold secrets.');
  if (role === 'agent') return { allow: true };

  if (role !== 'developer' && role !== 'tester') {
    return no(`The ${role} role can only read.`);
  }
  const isTest = picomatch([...testGlobs], { dot: true, nocase: true })(clean);
  if (role === 'developer' && isTest) {
    return no('The developer may not change tests. Change the code instead.');
  }
  if (role === 'tester' && !isTest) return no('The tester may only write test files.');
  return { allow: true };
}

/** A link must be allowed under the name used and under the name it leads to. */
export function guardWrite(
  role: string,
  path: { requested: string; relative: string },
  testGlobs?: readonly string[],
): WriteDecision {
  const asked = canWrite(role, path.requested, testGlobs);
  return asked.allow ? canWrite(role, path.relative, testGlobs) : asked;
}

/**
 * Files that change what runs later (scripts, hooks, editor tasks, CI, programs
 * Windows would pick up first). They must never be written without a person
 * looking, and a change to them ends auto-approval of project checks.
 */
export function isSensitiveWrite(path: string): boolean {
  return SENSITIVE(path.replaceAll('\\', '/'));
}
