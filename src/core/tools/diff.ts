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

/** Which lines of the old text a change touched. */
export interface Edits {
  /** Old line numbers of lines that were changed or removed. */
  changed: number[];
  /** For each pure insertion, the old line number just above it. */
  inserted: number[];
}

/** Undefined when the texts are too different to compare. */
export function changedLines(before: string, after: string): Edits | undefined {
  const patch = structuredPatch('a', 'b', before, after, undefined, undefined, LIMITS);
  if (!patch) return undefined;
  const changed = new Set<number>();
  const inserted = new Set<number>();
  for (const hunk of patch.hunks) {
    let old = hunk.oldStart;
    let before = '';
    for (const line of hunk.lines) {
      if (line.startsWith('-')) changed.add(old++);
      // A line that replaces another is already counted as changed.
      else if (line.startsWith('+')) {
        if (!before.startsWith('-')) inserted.add(old - 1);
      } else if (!line.startsWith('\\')) old++;
      before = line;
    }
  }
  const sorted = (found: Set<number>) => [...found].sort((a, b) => a - b);
  return { changed: sorted(changed), inserted: sorted(inserted) };
}
