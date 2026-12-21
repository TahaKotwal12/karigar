/** The shape of a project from its file names alone: cheap even when it is huge. */
import { loadIgnore, needsApprovalToRead } from '../safety/ignore';
import type { ToolContext } from './types';

export const OVERVIEW_LIMIT = 50_000;

const MAX_FOLDERS = 40;
const MAX_KINDS = 12;
const MAX_KEY = 40;

/** Files that say what a project is and how it is built. */
const KEY =
  /^(readme[^/]*|package\.json|pom\.xml|build\.gradle(\.kts)?|settings\.gradle(\.kts)?|makefile|cmakelists\.txt|dockerfile|docker-compose\.ya?ml|go\.mod|cargo\.toml|pyproject\.toml|requirements\.txt|[^/]+\.sln|[^/]+\.csproj|tsconfig\.json|karigar\.md|agents\.md)$/i;

/** The `count` largest, biggest first. */
const top = (counts: Map<string, number>, count: number) =>
  [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, count);

const bump = (counts: Map<string, number>, key: string) =>
  counts.set(key, (counts.get(key) ?? 0) + 1);

export async function overview(
  context: ToolContext,
  files: readonly string[],
  folder?: string,
): Promise<string> {
  const ignore = await loadIgnore(context.fs, context.root);
  const inside = folder?.replace(/\\/g, '/').replace(/^\.\/|\/+$/g, '');
  const prefix = inside && inside !== '.' ? `${inside}/` : '';
  const folders = new Map<string, number>();
  const kinds = new Map<string, number>();
  const keys: string[] = [];
  let total = 0;
  for (const path of files) {
    if (!path.startsWith(prefix)) continue;
    if (needsApprovalToRead(path) || ignore.isIgnored(path, false)) continue;
    total++;
    const rest = path.slice(prefix.length);
    const slash = rest.indexOf('/');
    if (slash > 0) bump(folders, `${rest.slice(0, slash)}/`);
    const name = rest.slice(rest.lastIndexOf('/') + 1);
    const dot = name.lastIndexOf('.');
    if (dot > 0) bump(kinds, name.slice(dot).toLowerCase());
    if (KEY.test(name)) keys.push(path);
  }
  if (!total) return 'No files here. Check the folder name with list_files.';
  // The shallowest key files say the most.
  const depth = (path: string) => path.split('/').length;
  keys.sort((a, b) => depth(a) - depth(b) || a.localeCompare(b));
  const many = files.length >= OVERVIEW_LIMIT;
  return [
    `${prefix || 'The project'}: ${many ? 'at least ' : ''}${total} files.`,
    folders.size &&
      `Folders (files inside): ${top(folders, MAX_FOLDERS)
        .map(([name, n]) => `${name} (${n})`)
        .join(', ')}${folders.size > MAX_FOLDERS ? ', …' : ''}`,
    kinds.size &&
      `Kinds of file: ${top(kinds, MAX_KINDS)
        .map(([kind, n]) => `${kind} ${n}`)
        .join(', ')}`,
    keys.length && `Key files: ${keys.slice(0, MAX_KEY).join(', ')}`,
  ]
    .filter(Boolean)
    .join('\n');
}
