/**
 * Names for the @file menu. It goes through the same path and ignore rules as the
 * file tools, and leaves out .env files, which the agent may only read after approval.
 */
import { AbortedError } from '../errors';
import { needsApprovalToRead } from '../safety/ignore';
import { openPath } from '../tools/access';
import type { ToolContext } from '../tools/types';
import { walk } from '../tools/walk';

const MAX_ENTRIES = 5000;
const MAX_DEPTH = 12;

/** Workspace-relative names, folders ending in "/", top levels first. */
export async function indexFiles(context: ToolContext): Promise<string[]> {
  const target = await openPath(context, '.');
  if (typeof target === 'string') return [];
  const found: string[] = [];
  for await (const entry of walk(context, target, MAX_DEPTH, () => {})) {
    if (context.signal?.aborted) throw new AbortedError();
    // A name with a line break could fake a second entry in the menu.
    if (/\p{Cc}/u.test(entry.relative) || needsApprovalToRead(entry.relative)) continue;
    found.push(entry.type === 'directory' ? `${entry.relative}/` : entry.relative);
    if (found.length >= MAX_ENTRIES) break;
  }
  return found;
}

const inOrder = (text: string, letters: string): boolean => {
  let at = 0;
  for (const letter of letters) {
    at = text.indexOf(letter, at) + 1;
    if (at === 0) return false;
  }
  return true;
};

/** 0 is the best match; undefined means no match. */
function score(path: string, query: string): number | undefined {
  const lower = path.toLowerCase();
  const name = lower.replace(/\/$/, '').replace(/^.*\//, '');
  if (name.startsWith(query)) return 0;
  if (name.includes(query)) return 1;
  if (lower.includes(query)) return 2;
  return inOrder(lower, query) ? 3 : undefined;
}

export function rankFiles(
  paths: readonly string[],
  query: string,
  limit: number,
): string[] {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return paths.slice(0, limit);
  const scored: { path: string; points: number }[] = [];
  for (const path of paths) {
    const points = score(path, wanted);
    if (points !== undefined) scored.push({ path, points });
  }
  scored.sort(
    (a, b) =>
      a.points - b.points || a.path.length - b.path.length || (a.path < b.path ? -1 : 1),
  );
  return scored.slice(0, limit).map((s) => s.path);
}
