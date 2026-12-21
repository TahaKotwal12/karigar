/** Stops checkpoints from copying a project too big to copy quickly. */
import { posix } from 'node:path';
import type { FileSystemPort } from '../ports';
import type { Repo } from './repo';

export interface Limits {
  maxFiles: number;
  maxBytes: number;
}

export const DEFAULT_LIMITS: Limits = { maxFiles: 20_000, maxBytes: 500 * 1024 * 1024 };

export interface Survey {
  /** Why checkpoints must not run, in words for the user. */
  tooBig?: string;
  /** Folders with their own git repository: git cannot snapshot inside them. */
  nested: string[];
}

/**
 * The first survey measures everything. Later ones measure only what is new or
 * changed, which is all a new snapshot has to copy.
 */
export async function survey(
  repo: Repo,
  fs: FileSystemPort,
  limits: Limits,
  first: boolean,
  signal?: AbortSignal,
): Promise<Survey> {
  const all = await repo.files(false, signal);
  const nested = all.filter((path) => path.endsWith('/'));
  if (all.length - nested.length > limits.maxFiles) {
    const tooBig = `this project has more than ${limits.maxFiles} files`;
    return { tooBig, nested };
  }
  let bytes = 0;
  for (const path of first ? all : await repo.files(true, signal)) {
    if (path.endsWith('/')) continue;
    const info = await fs.stat(posix.join(repo.root, path));
    if (info && !info.isSymlink) bytes += info.size;
    if (bytes > limits.maxBytes) {
      const megabytes = Math.round(limits.maxBytes / (1024 * 1024));
      return { tooBig: `its files are too large (over ${megabytes} MB)`, nested };
    }
  }
  return { nested };
}
