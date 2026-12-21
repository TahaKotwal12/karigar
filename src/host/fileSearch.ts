/** Answers the @file menu from the open folder, with a short-lived name list. */
import { indexFiles, rankFiles } from '../core/agent/suggest';
import { FileSystemError } from '../core/errors';
import type { FileSystemPort } from '../core/ports';

const KEEP_MS = 10_000;
const SHOWN = 20;

export interface FileSearchDeps {
  fs: FileSystemPort;
  root(): string | undefined;
  platform?: NodeJS.Platform;
  now?: () => number;
}

export function createFileSearch(deps: FileSearchDeps) {
  let cached: { root: string; at: number; names: Promise<string[]> } | undefined;

  async function index(root: string): Promise<string[]> {
    const context = {
      fs: deps.fs,
      root,
      platform: deps.platform,
      // The index only reads names, so nothing can ever need an answer.
      approval: { request: async () => ({ approved: false as const }) },
    };
    try {
      return await indexFiles(context);
    } catch (error) {
      // A folder that is not there (yet) simply has no files to offer.
      if (error instanceof FileSystemError) return [];
      throw error;
    }
  }

  return async (query: string): Promise<string[]> => {
    const root = deps.root();
    if (!root) return [];
    const now = (deps.now ?? Date.now)();
    if (!cached || cached.root !== root || now - cached.at > KEEP_MS) {
      // The promise is kept, so searches made meanwhile share one walk.
      const names = index(root);
      const mine = { root, at: now, names };
      cached = mine;
      names.catch(() => {
        if (cached === mine) cached = undefined;
      });
    }
    return rankFiles(await cached.names, query, SHOWN);
  };
}
