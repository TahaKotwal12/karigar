/**
 * For places the editor reports (problems, symbols): keeps only the files the
 * model may read, inside the folder and neither ignored nor secret.
 */
import { confine } from '../safety/confinement';
import { loadIgnore, needsApprovalToRead } from '../safety/ignore';
import { splitLines } from './access';
import type { ToolContext } from './types';

const MAX_FILE = 2 * 1024 * 1024;

export async function readable<T extends { path: string }>(
  context: ToolContext,
  items: readonly T[],
): Promise<(T & { relative: string })[]> {
  const { fs, root, platform } = context;
  const ignore = await loadIgnore(fs, root);
  const names = new Map<string, string | undefined>();
  const nameOf = async (path: string) => {
    try {
      const found = await confine(fs, root, path, { platform });
      const hidden = [found.requested, found.relative].some(
        (name) => ignore.isIgnored(name, false) || needsApprovalToRead(name),
      );
      return hidden ? undefined : found.relative;
    } catch {
      return undefined;
    }
  };
  const kept: (T & { relative: string })[] = [];
  for (const item of items) {
    if (!names.has(item.path)) names.set(item.path, await nameOf(item.path));
    const relative = names.get(item.path);
    if (relative !== undefined) kept.push({ ...item, relative });
  }
  return kept;
}

/** One line of a file already found readable, shortened; empty if it cannot be read. */
export async function readableLine(
  context: ToolContext,
  relative: string,
  line: number,
): Promise<string> {
  try {
    const path = `${context.root}/${relative}`;
    const info = await context.fs.stat(path);
    if (!info || info.size > MAX_FILE) return '';
    const text = splitLines(await context.fs.readFile(path))[line - 1];
    return text?.trim().slice(0, 160) ?? '';
  } catch {
    return '';
  }
}
