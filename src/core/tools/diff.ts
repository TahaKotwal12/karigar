/** The "before and after" view of a change. */
import { formatPatch, structuredPatch } from 'diff';

export interface FileDiff {
  /** Unified diff, the format git shows. */
  diff: string;
  added: number;
  removed: number;
}

/** Comparing two very different big files could freeze the editor. */
const LIMITS = { context: 3, timeout: 2000, maxEditLength: 20_000 };

const countLines = (text: string) =>
  text ? text.split('\n').length - (text.endsWith('\n') ? 1 : 0) : 0;

/** `before` is null for a new file. */
export function diffFiles(path: string, before: string | null, after: string): FileDiff {
  const from = before === null ? '/dev/null' : `a/${path}`;
  const patch = structuredPatch(
    from,
    `b/${path}`,
    before ?? '',
    after,
    undefined,
    undefined,
    LIMITS,
  );
  if (!patch) {
    return {
      diff: `--- ${from}\n+++ b/${path}\n(the change is too large to show line by line)\n`,
      added: countLines(after),
      removed: countLines(before ?? ''),
    };
  }
  const lines = patch.hunks.flatMap((hunk) => hunk.lines);
  return {
    diff: formatPatch(patch),
    added: lines.filter((line) => line.startsWith('+')).length,
    removed: lines.filter((line) => line.startsWith('-')).length,
  };
}
