/**
 * Makes the folder match an older snapshot. The caller has just saved the current
 * state, and nothing that is not in that safety copy is ever overwritten.
 */
import { posix } from 'node:path';
import type { ApprovalPort, FileSystemPort } from '../ports';
import { splitZero, type Repo } from './repo';

export interface RestoreResult {
  restored: string[];
  deleted: string[];
  /** Left as they are: the user said no, or changing them would lose something. */
  kept: string[];
  /** Restore this one to undo the restore. */
  safetyId: string;
}

export interface RestoreContext {
  repo: Repo;
  fs: FileSystemPort;
  approval: ApprovalPort;
  signal?: AbortSignal;
  /** Paths that no longer match the safety copy. */
  changedSince(): Promise<Set<string>>;
}

interface Change {
  path: string;
  /** Added since the snapshot, so going back means deleting it. */
  added: boolean;
}

/** A nested repository entry; git cannot restore or delete what is inside. */
const REPOSITORY = '160000';

async function changes(
  { repo, signal }: RestoreContext,
  target: string,
  now: string,
): Promise<Change[]> {
  const args = ['diff', '--raw', '--no-renames', '-z', target, now, '--'];
  const parts = splitZero(await repo.run(args, signal));
  const found: Change[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [oldMode, newMode, , , status] = (parts[i] ?? '').slice(1).split(' ');
    if (oldMode === REPOSITORY || newMode === REPOSITORY) continue;
    found.push({ path: parts[i + 1] ?? '', added: status === 'A' });
  }
  return found;
}

/** True when a folder on the way is a link or a file: going through is unsafe. */
async function blocked({ repo, fs }: RestoreContext, path: string): Promise<boolean> {
  const parts = path.split('/').slice(0, -1);
  for (let i = 1; i <= parts.length; i++) {
    const info = await fs.stat(posix.join(repo.root, ...parts.slice(0, i)));
    if (!info) return false;
    if (info.isSymlink || info.type !== 'directory') return true;
  }
  return false;
}

/** Windows limits how long one command line can be. */
function batches(paths: string[]): string[][] {
  const out: string[][] = [];
  let size = Infinity;
  for (const path of paths) {
    if (size + path.length > 6000) {
      out.push([]);
      size = 0;
    }
    out.at(-1)?.push(path);
    size += path.length + 3;
  }
  return out;
}

async function checkout(
  context: RestoreContext,
  target: string,
  wanted: Change[],
  result: RestoreResult,
  current: Set<string>,
): Promise<void> {
  const safe: string[] = [];
  for (const { path } of wanted) {
    const onDisk = await context.fs.stat(posix.join(context.repo.root, path));
    // Something there that the safety copy does not hold would be lost.
    const unsaved = onDisk && !current.has(path);
    if (unsaved || (await blocked(context, path))) result.kept.push(path);
    else safe.push(path);
  }
  for (const group of batches(safe)) {
    const args = ['--literal-pathspecs', 'checkout', '--quiet', target, '--', ...group];
    await context.repo.run(args, context.signal);
    result.restored.push(...group);
  }
}

/** Removes folders that deleting left empty. */
async function prune({ repo, fs }: RestoreContext, path: string): Promise<void> {
  for (let dir = posix.dirname(path); dir !== '.'; dir = posix.dirname(dir)) {
    const absolute = posix.join(repo.root, dir);
    if ((await fs.readDirectory(absolute)).length > 0) return;
    await fs.delete(absolute);
  }
}

/** Returns what was edited while the question was open: leave those alone. */
async function removeAdded(
  context: RestoreContext,
  added: string[],
  result: RestoreResult,
): Promise<Set<string>> {
  const untouched = new Set<string>();
  if (added.length === 0) return untouched;
  // The old ignore files are back by now. What they cover was probably there all
  // along, only left out of the old snapshot, so it is not offered for deletion.
  await context.repo.writeExcludes();
  const args = ['ls-files', '-z', '--cached', '--ignored', '--exclude-standard'];
  const ignored = new Set(splitZero(await context.repo.run(args, context.signal)));
  const leftOut = await context.repo.isLeftOut();
  const paths: string[] = [];
  for (const path of added) {
    const there = await context.fs.stat(posix.join(context.repo.root, path));
    if (!there) continue;
    const covered = ignored.has(path) || leftOut(path);
    if (covered || (await blocked(context, path))) result.kept.push(path);
    else paths.push(path);
  }
  if (paths.length === 0) return untouched;
  const reason = 'These files were added after the checkpoint you are restoring.';
  const decision = await context.approval.request(
    { kind: 'delete', paths, reason },
    context.signal,
  );
  // Deciding takes time, and anything typed meanwhile is in no snapshot.
  const edited = await context.changedSince();
  if (!decision.approved) {
    result.kept.push(...paths);
    return edited;
  }
  for (const path of paths) {
    if (edited.has(path) || (await blocked(context, path))) {
      result.kept.push(path);
      continue;
    }
    await context.fs.delete(posix.join(context.repo.root, path));
    result.deleted.push(path);
    await prune(context, path);
  }
  return edited;
}

export async function restoreSnapshot(
  context: RestoreContext,
  target: string,
  safetyId: string,
): Promise<RestoreResult> {
  const result: RestoreResult = { restored: [], deleted: [], kept: [], safetyId };
  const all = await changes(context, target, safetyId);
  const list = ['ls-tree', '-r', '-z', '--name-only', safetyId];
  const current = new Set(splitZero(await context.repo.run(list, context.signal)));
  const older = all.filter((change) => !change.added);
  const isRule = ({ path }: Change) => /(^|\/)\.(git|karigar)ignore$/.test(path);

  await checkout(context, target, older.filter(isRule), result, current);
  const added = all.filter((change) => change.added).map(({ path }) => path);
  const edited = await removeAdded(context, added, result);
  const rest: Change[] = [];
  for (const change of older.filter((one) => !isRule(one))) {
    // A path we deleted ourselves is not an edit: it was not in this list.
    if (edited.has(change.path)) result.kept.push(change.path);
    else rest.push(change);
  }
  await checkout(context, target, rest, result, current);
  return result;
}
