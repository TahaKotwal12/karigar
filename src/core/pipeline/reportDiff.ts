/** Files changed and their line counts, read from a unified diff. */
export interface FileStat {
  path: string;
  added: number;
  removed: number;
}

export function fileStats(diff: string): FileStat[] {
  const files: FileStat[] = [];
  let current: FileStat | undefined;
  // `+++`/`---` are file headers only before the first hunk; inside one they are changed lines.
  let inHunk = false;
  for (const line of diff.split('\n')) {
    const header = /^diff --git a\/.+ b\/(.+)$/.exec(line);
    if (header) {
      current = { path: header[1] as string, added: 0, removed: 0 };
      files.push(current);
      inHunk = false;
    } else if (line.startsWith('@@')) {
      inHunk = true;
    } else if (
      !current ||
      (!inHunk && (line.startsWith('+++') || line.startsWith('---')))
    ) {
      continue;
    } else if (line.startsWith('+')) current.added += 1;
    else if (line.startsWith('-')) current.removed += 1;
  }
  return files;
}
