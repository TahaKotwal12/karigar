/**
 * Visits a folder level by level, so a cut-off result still shows the top of the
 * tree. Ignored entries are skipped and links are reported but never followed.
 */
import { AbortedError, FileSystemError } from '../errors';
import type { DirectoryEntry } from '../ports';
import type { Target } from './access';
import type { ToolContext } from './types';

export interface Found extends DirectoryEntry {
  /** Relative to the workspace, with forward slashes. */
  relative: string;
  absolute: string;
}

async function entriesOf(context: ToolContext, path: string, onSkip: () => void) {
  try {
    return await context.fs.readDirectory(path);
  } catch (error) {
    // A locked or vanished folder must not fail the whole walk.
    if (error instanceof FileSystemError) {
      onSkip();
      return [];
    }
    throw error;
  }
}

export async function* walk(
  context: ToolContext,
  start: Target,
  maxDepth: number,
  onSkip: () => void,
): AsyncGenerator<Found> {
  let level = [{ absolute: start.absolute, relative: start.relative }];
  for (let depth = 1; depth <= maxDepth && level.length; depth++) {
    const next: typeof level = [];
    for (const folder of level) {
      if (context.signal?.aborted) throw new AbortedError();
      const entries = await entriesOf(context, folder.absolute, onSkip);
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const entry of entries) {
        const relative = folder.relative
          ? `${folder.relative}/${entry.name}`
          : entry.name;
        const isDirectory = entry.type === 'directory';
        if (start.ignore.isIgnored(relative, isDirectory)) continue;
        const absolute = `${folder.absolute.replace(/[\\/]$/, '')}/${entry.name}`;
        yield { ...entry, relative, absolute };
        if (isDirectory && !entry.isSymlink) next.push({ absolute, relative });
      }
    }
    level = next;
  }
}

/** A file name may contain line breaks, which would fake extra entries. */
export const printable = (name: string) => name.replace(/\p{Cc}/gu, '?');
