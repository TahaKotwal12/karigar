/**
 * A second look at shell commands for the roles that may write only part of the
 * project. The Developer must not change tests, the Tester must not change other
 * files. This reads the redirects (`> file`) and the usual file-changing programs
 * (rm, mv, cp, tee, sed -i, git checkout ...). It is a safety net, not a sandbox: a
 * script that writes files by itself is not seen here, so the pipeline also hashes
 * the test files before and after the Developer works (T23).
 *
 * When a command cannot be followed (it changes folder, or picks files by itself)
 * a limited role is refused rather than guessed at.
 */
import picomatch from 'picomatch';
import { DEFAULT_SAFETY } from '../config';
import { isShell, programOf, type Program } from './commandRules';
import { parseCommand } from './shellParse';

export interface RoleCommandOptions {
  /** The folder the command runs in, relative to the workspace root. */
  cwd?: string;
  /** The workspace root, to turn absolute paths into relative ones. */
  root?: string;
  testGlobs?: readonly string[];
}

const MAX_DEPTH = 4;
const HARMLESS = /^(\/dev\/(null|stdout|stderr)|nul|\$null)$/i;
const DELETE_OR_MOVE = new Set([
  'rm',
  'rmdir',
  'del',
  'erase',
  'rd',
  'unlink',
  'shred',
  'mv',
  'move',
  'ren',
  'rename',
  'remove-item',
  'move-item',
  'rename-item',
  'ri',
  'mi',
  'rni',
]);
const WRITERS = new Set([
  'tee',
  'touch',
  'truncate',
  'set-content',
  'add-content',
  'out-file',
  'clear-content',
  'new-item',
  'sc',
  'ac',
  'ni',
]);
// These edit files only when the in-place flag is given; otherwise they just read.
const IN_PLACE_EDITORS = new Set(['sed', 'perl', 'ruby']);
const DESTINATION_LAST = new Set([
  'cp',
  'copy',
  'install',
  'ln',
  'xcopy',
  'copy-item',
  'cpi',
]);
// After these, later paths in the same command line cannot be placed reliably.
const CHANGES_FOLDER = new Set(['cd', 'chdir', 'pushd', 'popd', 'set-location', 'sl']);
// They pick the files to change by themselves.
const PICKS_OWN_FILES = new Set(['xargs', 'rsync', 'robocopy']);
const GIT_PATH_REWRITES = new Set(['checkout', 'restore', 'rm', 'mv']);
// Rewrite the whole working folder whatever the arguments are.
const GIT_WHOLE_TREE = new Set([
  'stash',
  'reset',
  'clean',
  'apply',
  'am',
  'cherry-pick',
  'revert',
  'merge',
  'rebase',
  'pull',
  'switch',
]);
const REMOVES_FOLDERS = new Set(['rmdir', 'rd']);

const isFlag = (word: string) => /^-/.test(word) || /^\/[a-z?]{1,2}$/i.test(word);
const dynamic = (word: string) => /[$`]/.test(word);
const isRecursive = (word: string) => /^(-[a-z]*r[a-z]*|--recursive|\/s)$/i.test(word);
const isAbsolute = (word: string) => /^([A-Za-z]:)?\//.test(word);
const hasWildcard = (path: string) => /[*?[\]{}]/.test(path);

interface Target {
  /** What the command said (or why it is refused). */
  raw: string;
  /** Workspace-relative, forward slashes; undefined when it cannot be known. */
  path?: string;
  /** The command cannot be followed, so a limited role is refused. */
  opaque?: boolean;
  /** Whole folders are removed: they may hold test files. */
  wholeFolder?: boolean;
}

function relativeTo(raw: string, options: RoleCommandOptions): string | undefined {
  if (dynamic(raw)) return undefined;
  let word = raw.replaceAll('\\', '/');
  const root = options.root?.replaceAll('\\', '/').replace(/\/+$/, '');
  if (root && word.toLowerCase().startsWith(`${root.toLowerCase()}/`)) {
    word = word.slice(root.length + 1);
  }
  if (isAbsolute(word)) return undefined;
  const base = (options.cwd ?? '').replaceAll('\\', '/');
  const parts: string[] = [];
  for (const part of `${base}/${word}`.split('/')) {
    // Windows ignores trailing dots and spaces, and short names (TESTS~1) hide names.
    const cleaned = part === '..' ? part : part.replace(/[. ]+$/, '');
    if (/~\d/.test(cleaned)) return undefined;
    if (!cleaned || cleaned === '.') continue;
    if (cleaned === '..') parts.pop();
    else parts.push(cleaned);
  }
  return parts.join('/');
}

/** Files an in-place editor (sed -i, perl -pi) changes; none when it only reads. */
function inPlaceTargets(name: string, args: string[]): string[] {
  const inPlace = args.some((a) => /^--in-place/.test(a) || /^-[a-zA-Z]*i/.test(a));
  if (!inPlace) return [];
  const files: string[] = [];
  let hasScriptFlag = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    if (/^(--expression|--file|-[a-zA-Z]*[ef])$/.test(arg)) {
      hasScriptFlag = true;
      i++; // the next word is the script, not a file
    } else if (!isFlag(arg)) files.push(arg);
  }
  if (name === 'sed' && !hasScriptFlag) files.shift(); // the first word is the script
  return files;
}

/** Files and folders a command changes, from the parts of one command line. */
function targetsOf(program: Program, writes: string[]): string[] {
  const { name, args } = program;
  const files = args.filter((a) => !isFlag(a));
  const out = [...writes];
  if (DELETE_OR_MOVE.has(name) || WRITERS.has(name)) out.push(...files);
  else if (IN_PLACE_EDITORS.has(name)) out.push(...inPlaceTargets(name, args));
  else if (DESTINATION_LAST.has(name)) {
    const last = files.at(-1);
    if (last) out.push(last);
    for (const [i, arg] of args.entries()) {
      if (/^(-t|--target-directory)$/.test(arg) && args[i + 1])
        out.push(args[i + 1] ?? '');
      const joined = /^--target-directory=(.+)$/.exec(arg);
      if (joined?.[1]) out.push(joined[1]);
    }
  } else if (name === 'dd') {
    for (const arg of args) if (arg.startsWith('of=')) out.push(arg.slice(3));
  } else if (name === 'git') {
    const [sub, ...rest] = files;
    if (sub && GIT_PATH_REWRITES.has(sub)) out.push(...(rest.length ? rest : ['.']));
    else if (sub && GIT_WHOLE_TREE.has(sub)) out.push('.');
  }
  return out;
}

/** A reason to refuse a command that cannot be followed, if it is one. */
function opaqueReason({ name, args }: Program): string | undefined {
  if (CHANGES_FOLDER.has(name)) {
    return `"${name}" (the folder changes, so later paths cannot be checked)`;
  }
  if (PICKS_OWN_FILES.has(name)) return `"${name}" (it picks the files itself)`;
  if (name === 'find' && args.some((a) => /^-(delete|exec|execdir|ok|okdir)$/.test(a))) {
    return '"find" with -delete or -exec (it picks the files itself)';
  }
  if (
    name === 'git' &&
    args.some((a) => a === '-C' || a === '-c' || /^--(git-dir|work-tree)/.test(a))
  ) {
    return '"git" with -C, -c, --git-dir or --work-tree (it changes where git works)';
  }
  return undefined;
}

function innerCommand({ name, args }: Program): string | undefined {
  if (name === 'eval') return args.join(' ');
  if (!isShell(name)) return undefined;
  const at = args.findIndex((a) => /^(-[a-z]*c|-command|\/c|\/k)$/i.test(a));
  return at < 0 ? undefined : args.slice(at + 1).join(' ');
}

function collect(
  command: string,
  options: RoleCommandOptions,
  depth: number,
  found: Target[],
): void {
  if (depth > MAX_DEPTH) {
    found.push({ raw: '(nested too deeply)' });
    return;
  }
  const parsed = parseCommand(command);
  for (const text of parsed.nested) collect(text, options, depth + 1, found);
  for (const part of parsed.parts) {
    const program = programOf(part.words);
    const opaque =
      opaqueReason(program) ??
      (part.words.some((w) => PICKS_OWN_FILES.has(w.toLowerCase()))
        ? `"${part.words.find((w) => PICKS_OWN_FILES.has(w.toLowerCase()))}" (it picks the files itself)`
        : undefined);
    if (opaque) found.push({ raw: opaque, opaque: true });
    const removesFolders =
      REMOVES_FOLDERS.has(program.name) ||
      (program.name === 'rm' && program.args.some(isRecursive));
    if (removesFolders) found.push({ raw: program.name, wholeFolder: true });
    const inner = innerCommand(program);
    if (inner !== undefined) collect(inner, options, depth + 1, found);
    for (const raw of targetsOf(program, part.writes)) {
      if (HARMLESS.test(raw)) continue;
      found.push({ raw, path: relativeTo(raw, options) });
    }
  }
}

/**
 * Why this command may not run for this role, or undefined when it may.
 * Only the developer and the tester are limited here; other roles are limited by
 * the tools they are given.
 */
export function checkRoleCommand(
  role: string,
  command: string,
  options: RoleCommandOptions = {},
): string | undefined {
  if (role !== 'developer' && role !== 'tester') return undefined;
  const globs = [...(options.testGlobs ?? DEFAULT_SAFETY.testPathGlobs)];
  const matches = picomatch(globs, { dot: true, nocase: true });
  // A folder counts as test files when the files inside it would.
  const isTest = (path: string) => matches(path) || matches(`${path}/x`);
  const found: Target[] = [];
  collect(command, options, 0, found);
  for (const { raw, path, opaque, wholeFolder } of found) {
    const shown = raw.length > 80 ? `${raw.slice(0, 80)}...` : raw;
    if (opaque) return `the ${role} may not run ${raw}`;
    if (wholeFolder) {
      if (role === 'developer') {
        return 'the developer may not remove whole folders from the shell, because they may hold tests. Remove the files by name.';
      }
      continue;
    }
    if (path === undefined) {
      return `the ${role} may not run a command that changes a file whose name is built at run time ("${shown}")`;
    }
    const wildcard = hasWildcard(path);
    // The whole project could include test files.
    if (role === 'developer' && path === '') {
      return `the developer may not change "${shown}", because it may include test files. Name the files directly.`;
    }
    if (role === 'developer' && wildcard) {
      // A pattern like src/*.ts: refuse when a test file could match it.
      const pattern = picomatch(path, { dot: true, nocase: true });
      const samples = ['a.test.ts', 'a.spec.ts', 'a_test.py', 'test_a.py', 'a.test.js'];
      const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
      if (samples.some((s) => pattern(`${dir}${s}`))) {
        return `the developer may not change "${shown}", because it may include test files. Name the files directly.`;
      }
    }
    const sample = wildcard ? path.replace(/[*?[\]{}]+/g, 'x') : path;
    const test = isTest(sample);
    if (role === 'developer' && test) {
      return `the developer may not change tests, and this command changes "${shown}"`;
    }
    if (role === 'tester' && !test) {
      return `the tester may only change test files, and this command changes "${shown}"`;
    }
  }
  return undefined;
}
