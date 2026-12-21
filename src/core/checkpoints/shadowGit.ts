/**
 * Checkpoints: snapshots of the workspace in a second git repository kept in the
 * extension's storage. The user's own .git is never read or written.
 */
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { AbortedError, CheckpointError } from '../errors';
import type { ApprovalPort, FileSystemPort, GitPort } from '../ports';
import { DEFAULT_LIMITS, survey, type Limits } from './guards';
import { Repo, splitZero } from './repo';
import { restoreSnapshot, type RestoreResult } from './restore';

export interface ShadowGitOptions extends Partial<Limits> {
  git: GitPort;
  fs: FileSystemPort;
  /** The workspace folder. */
  root: string;
  /** The extension's global storage folder. */
  storage: string;
  platform?: NodeJS.Platform;
}

export interface SnapshotResult {
  /** Missing when no snapshot was taken. */
  id?: string;
  /** For the user, said once. */
  warning?: string;
}

export interface Snapshot {
  id: string;
  /** Milliseconds since 1970. */
  time: number;
  label: string;
}

const ID = /^[0-9a-f]{7,64}$/;
export const CHECKPOINT_FAILED =
  'This checkpoint could not be saved, so this step cannot be undone.';
const OFF = 'Checkpoints are off for this project';

/** True for a warning that means a change has no restore point. */
export const isCheckpointFailure = (message: string) =>
  message === CHECKPOINT_FAILED || message.startsWith(OFF);

const slashes = (path: string) => path.replaceAll('\\', '/').replace(/\/+$/, '');

export class ShadowGit {
  private readonly root: string;
  private readonly repo: Repo;
  private readonly limits: Limits;
  private ready = false;
  private failures = 0;
  private off?: string;
  private readonly seenNested = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: ShadowGitOptions) {
    this.root = slashes(options.root);
    const name = createHash('sha256').update(this.root).digest('hex').slice(0, 16);
    const gitDir = posix.join(slashes(options.storage), 'shadow-git', name);
    this.repo = new Repo(options.git, options.fs, this.root, gitDir);
    this.limits = {
      maxFiles: options.maxFiles ?? DEFAULT_LIMITS.maxFiles,
      maxBytes: options.maxBytes ?? DEFAULT_LIMITS.maxBytes,
    };
  }

  /** Throws only AbortedError: a task must not fail because a snapshot did. */
  snapshot(label: string, signal?: AbortSignal): Promise<SnapshotResult> {
    return this.inTurn(async () => {
      if (this.off) return {};
      try {
        const result = await this.take(label, signal);
        this.failures = 0;
        return result;
      } catch (error) {
        if (error instanceof AbortedError) throw error;
        // Most likely too slow or too big for git: stop trying before every step.
        if (++this.failures >= 3) return this.disable('git failed three times in a row');
        return { warning: CHECKPOINT_FAILED };
      }
    });
  }

  list(signal?: AbortSignal): Promise<Snapshot[]> {
    return this.inTurn(async () => {
      if (!(await this.options.fs.stat(posix.join(this.repo.gitDir, 'HEAD')))) return [];
      // --all also works before the first commit, where naming HEAD would fail.
      const args = ['log', '--all', '--topo-order', '--format=%H%x1f%ct%x1f%s'];
      const out = await this.repo.run(args, signal);
      return out
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const [id = '', seconds, label = ''] = line.split('\x1f');
          return { id, time: Number(seconds) * 1000, label };
        });
    });
  }

  /** A patch from one snapshot to another. Redact it before showing or sending. */
  diff(from: string, to: string, signal?: AbortSignal): Promise<string> {
    return this.inTurn(async () => {
      this.check(from, to);
      const flags = ['--no-ext-diff', '--no-textconv', '--no-renames'];
      return this.repo.run(['diff', ...flags, from, to, '--'], signal);
    });
  }

  /** Whether any file now differs from a snapshot. */
  changedSince(id: string, signal?: AbortSignal): Promise<boolean> {
    return this.inTurn(async () => {
      this.check(id);
      await this.repo.stage(signal);
      const args = ['diff', '--cached', '--name-only', '--no-renames', '-z'];
      return splitZero(await this.repo.run([...args, id, '--'], signal)).length > 0;
    });
  }

  restore(
    id: string,
    context: { approval: ApprovalPort; signal?: AbortSignal },
  ): Promise<RestoreResult> {
    return this.inTurn(async () => {
      this.check(id);
      if (this.off) throw new CheckpointError('disabled');
      const safety = await this.take('before restore', context.signal);
      if (!safety.id) throw new CheckpointError('disabled');
      const known = ['cat-file', '-e', `${id}^{commit}`];
      await this.repo.run(known, context.signal).catch((error: unknown) => {
        if (error instanceof AbortedError) throw error;
        throw new CheckpointError('unknown_snapshot', { cause: error });
      });
      const world = { repo: this.repo, fs: this.options.fs, ...context };
      const safetyId = safety.id;
      const changedSince = async () => {
        await this.repo.stage(context.signal);
        const args = ['diff', '--cached', '--name-only', '--no-renames', '-z'];
        const out = await this.repo.run([...args, safetyId, '--'], context.signal);
        return new Set(splitZero(out));
      };
      try {
        return await restoreSnapshot({ ...world, changedSince }, id, safetyId);
      } catch (error) {
        if (error instanceof AbortedError) throw error;
        throw new CheckpointError('partial', { cause: error, safetyId });
      }
    });
  }

  private check(...ids: string[]): void {
    if (!ids.every((id) => ID.test(id))) throw new CheckpointError('unknown_snapshot');
  }

  /** Two git commands at once would fight over the index. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work);
    this.queue = next.catch(() => {});
    return next;
  }

  private disable(reason: string): SnapshotResult {
    this.off = reason;
    return { warning: `Checkpoints are off for this project: ${reason}.` };
  }

  private async whyNot(): Promise<string | undefined> {
    const { git, fs, platform = process.platform } = this.options;
    // Path joining would silently break a network path, and its safety checks.
    if (this.root.startsWith('//')) return 'network folders are not supported';
    if (/^([A-Za-z]:)?$/.test(this.root)) return 'the workspace is a whole drive';
    if (!(await git.isAvailable())) return 'git 2.32 or newer was not found';
    const fold = (path: string) =>
      platform === 'win32' || platform === 'darwin' ? path.toLowerCase() : path;
    const real = async (path: string) =>
      slashes(await fs.realPath(path).catch(() => path));
    const [inner, outer] = [await real(this.options.storage), await real(this.root)];
    return `${fold(inner)}/`.startsWith(`${fold(outer)}/`)
      ? "Karigar's storage folder is inside this workspace"
      : undefined;
  }

  private async take(label: string, signal?: AbortSignal): Promise<SnapshotResult> {
    if (signal?.aborted) throw new AbortedError();
    if (!this.ready) {
      const reason = await this.whyNot();
      if (reason) return this.disable(reason);
      await this.repo.create(signal);
    }
    try {
      return await this.commit(label, signal);
    } catch (error) {
      // A stopped git command can leave its lock behind.
      await this.repo.unlock();
      throw error;
    }
  }

  private async commit(label: string, signal?: AbortSignal): Promise<SnapshotResult> {
    await this.repo.writeExcludes();
    const { fs } = this.options;
    const found = await survey(this.repo, fs, this.limits, !this.ready, signal);
    if (found.tooBig) return this.disable(found.tooBig);
    const fresh = found.nested.filter((path) => !this.seenNested.has(path));
    for (const path of fresh) this.seenNested.add(path);

    await this.repo.stage(signal);
    const clean = label.replace(/[\x00-\x1f]+/g, ' ').slice(0, 200) || 'snapshot';
    const flags = ['--quiet', '--allow-empty', '--no-verify'];
    await this.repo.run(['commit', ...flags, '-m', clean], signal);
    const id = (await this.repo.run(['rev-parse', 'HEAD'], signal)).trim();
    this.ready = true;
    if (!fresh.length) return { id };
    const names = fresh.slice(0, 3).join(', ');
    return {
      id,
      warning: `Checkpoints do not cover folders with their own git repository: ${names}`,
    };
  }
}
