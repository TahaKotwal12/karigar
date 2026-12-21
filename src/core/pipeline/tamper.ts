/**
 * Second layer against test tampering (docs/PIPELINE.md). The write guard stops the
 * Developer writing tests; this notices if a test still changed, for example through
 * a script. Take a snapshot after the Tester is done and again after the Developer,
 * then compare. Covers test files, conftest.py, test config files, the pytest part of
 * pyproject.toml and setup.cfg, and the package.json test scripts (changing those can
 * make any test pass).
 */
import { createHash } from 'node:crypto';
import picomatch from 'picomatch';
import { DEFAULT_SAFETY } from '../config';
import { FileSystemError } from '../errors';
import type { FileSystemPort } from '../ports';
import type { Warning } from './types';

/** path -> fingerprint. The key INCOMPLETE is set when a cap cut the walk short. */
export type TestSnapshot = Record<string, string>;

export interface TestChanges {
  modified: string[];
  deleted: string[];
  added: string[];
  /** A snapshot was cut short, so some changes may not be visible. */
  incomplete: boolean;
}

const INCOMPLETE = '#incomplete';
/** Never worth walking, at any depth. */
const ALWAYS_SKIPPED = new Set([
  'node_modules',
  '.git',
  '.karigar',
  '.venv',
  'venv',
  '__pycache__',
]);
/** Build output at the top of the project; the same names deeper may hold real tests. */
const ROOT_SKIPPED = new Set(['dist', 'out', 'build', 'target', '.next', 'coverage']);
/** Files that decide what the tests do, without being tests. */
const CONFIG_GLOBS = [
  'pytest.ini',
  'tox.ini',
  '.mocharc*',
  '**/jest.config.*',
  '**/vitest.config.*',
  '**/pytest.ini',
];
const MAX_FILES_SEEN = 20_000;
const MAX_FILES_HASHED = 3_000;
const MAX_BYTES_READ = 1_000_000;
const MAX_LISTED = 8;
const TEST_SCRIPT_NAME = /^(pre|post)?test(:.*)?$/;

const fingerprint = (data: Uint8Array | string) =>
  createHash('sha256').update(data).digest('hex');

async function read(fs: FileSystemPort, path: string): Promise<Uint8Array | undefined> {
  try {
    return await fs.readFile(path);
  } catch (error) {
    if (error instanceof FileSystemError) return undefined;
    throw error;
  }
}

/** The test scripts (test, pretest, posttest, test:*) and the "jest" settings. */
async function packageTestSettings(fs: FileSystemPort, root: string) {
  const data = await read(fs, `${root}/package.json`);
  if (!data) return undefined;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(data)) as {
      scripts?: Record<string, unknown>;
      jest?: unknown;
    } | null;
    const scripts = Object.entries(parsed?.scripts ?? {})
      .filter(([name]) => TEST_SCRIPT_NAME.test(name))
      .sort(([a], [b]) => a.localeCompare(b));
    return fingerprint(JSON.stringify([scripts, parsed?.jest ?? null]));
  } catch {
    // A broken package.json is still a change worth noticing.
    return fingerprint(data);
  }
}

/** Only the pytest sections of an ini or toml file, so adding a dependency is not a change. */
async function pytestSections(
  fs: FileSystemPort,
  root: string,
  name: string,
): Promise<string | undefined> {
  const data = await read(fs, `${root}/${name}`);
  if (!data) return undefined;
  const kept: string[] = [];
  let inside = false;
  for (const line of new TextDecoder().decode(data).split('\n')) {
    if (/^\s*\[/.test(line)) inside = /pytest/i.test(line);
    if (inside) kept.push(line.trimEnd());
  }
  return kept.length > 0 ? fingerprint(kept.join('\n')) : undefined;
}

export async function snapshotTests(
  fs: FileSystemPort,
  root: string,
  testGlobs: readonly string[] = DEFAULT_SAFETY.testPathGlobs,
): Promise<TestSnapshot> {
  const matches = picomatch([...testGlobs, ...CONFIG_GLOBS], { dot: true, nocase: true });
  const snapshot: TestSnapshot = {};
  const base = root.replaceAll('\\', '/').replace(/\/+$/, '');
  let seen = 0;
  let hashed = 0;
  const queue = [base];
  while (queue.length > 0) {
    const folder = queue.pop() ?? '';
    let entries;
    try {
      entries = await fs.readDirectory(folder);
    } catch (error) {
      if (error instanceof FileSystemError) continue;
      throw error;
    }
    // A fixed order, so a cap cuts the same place in every snapshot.
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isSymlink) continue;
      const path = `${folder}/${entry.name}`;
      const relative = path.slice(base.length + 1);
      if (entry.type === 'directory') {
        const skip =
          ALWAYS_SKIPPED.has(entry.name) ||
          (folder === base && ROOT_SKIPPED.has(entry.name));
        if (!skip) queue.push(path);
      } else if (entry.type === 'file') {
        if (++seen > MAX_FILES_SEEN) {
          snapshot[INCOMPLETE] = 'too many files';
          continue;
        }
        if (!matches(relative)) continue;
        if (++hashed > MAX_FILES_HASHED) {
          snapshot[INCOMPLETE] = 'too many test files';
          continue;
        }
        const info = await fs.stat(path);
        // Too big to read cheaply: its size is the best cheap fingerprint.
        if (!info || info.size > MAX_BYTES_READ) {
          snapshot[relative] = `size:${info?.size ?? 'unknown'}`;
          continue;
        }
        const data = await read(fs, path);
        snapshot[relative] = data ? fingerprint(data) : 'unreadable';
      }
    }
  }
  const script = await packageTestSettings(fs, base);
  if (script) snapshot['package.json#test-scripts'] = script;
  for (const name of ['pyproject.toml', 'setup.cfg']) {
    const section = await pytestSections(fs, base, name);
    if (section) snapshot[`${name}#pytest`] = section;
  }
  return snapshot;
}

export function compareSnapshots(before: TestSnapshot, after: TestSnapshot): TestChanges {
  const changes: TestChanges = {
    modified: [],
    deleted: [],
    added: [],
    incomplete: INCOMPLETE in before || INCOMPLETE in after,
  };
  for (const [path, hash] of Object.entries(before)) {
    if (path === INCOMPLETE) continue;
    const now = after[path];
    if (now === undefined) changes.deleted.push(path);
    else if (now !== hash) changes.modified.push(path);
  }
  for (const path of Object.keys(after)) {
    if (path !== INCOMPLETE && !(path in before)) changes.added.push(path);
  }
  changes.modified.sort();
  changes.deleted.sort();
  changes.added.sort();
  return changes;
}

const names = (paths: string[]) =>
  paths.length > MAX_LISTED
    ? `${paths.slice(0, MAX_LISTED).join(', ')} and ${paths.length - MAX_LISTED} more`
    : paths.join(', ');

/** One warning per kind of change, in words the Reviewer and the report can show. */
export function tamperWarnings(changes: TestChanges, taskId?: string): Warning[] {
  const parts: [string, string[]][] = [
    ['changed', changes.modified],
    ['deleted', changes.deleted],
    ['added', changes.added],
  ];
  const warnings: Warning[] = parts
    .filter(([, paths]) => paths.length > 0)
    .map(([verb, paths]) => ({
      kind: 'tamper' as const,
      message: `The developer step ${verb} test files: ${names(paths)}. Tests are only meant to be changed by the tester.`,
      ...(taskId && { taskId }),
    }));
  if (changes.incomplete) {
    warnings.push({
      kind: 'tamper',
      message:
        'There are too many files to check them all, so the test tamper check is incomplete.',
      ...(taskId && { taskId }),
    });
  }
  return warnings;
}
