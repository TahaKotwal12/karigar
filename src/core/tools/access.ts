/** What every file tool does first: confine the path, then apply ignore rules. */
import { confine, type Confined } from '../safety/confinement';
import { loadIgnore, type IgnoreRules } from '../safety/ignore';
import type { FileStat } from '../ports';
import type { ToolContext } from './types';

export interface Target extends Confined {
  info: FileStat;
  ignore: IgnoreRules;
}

/** The target, or the reason (for the model) it cannot be used. */
export async function openPath(
  context: ToolContext,
  path: string,
): Promise<Target | string> {
  const { fs, root, platform } = context;
  const confined = await confine(fs, root, path, { platform });
  const info = await fs.stat(confined.absolute);
  if (!info || info.type === 'missing') {
    return `"${path}" does not exist. Use list_files to see what is there.`;
  }
  const ignore = await loadIgnore(fs, root);
  const isDirectory = info.type === 'directory';
  // Both names: a link must not be a way around the rules.
  const hidden = [confined.requested, confined.relative].some((name) =>
    ignore.isIgnored(name, isDirectory),
  );
  if (hidden) {
    return `"${path}" is excluded by the project's ignore rules. Work without it.`;
  }
  return { ...confined, info, ignore };
}

const CHECK_BYTES = 1 << 20;

/** Text files do not contain the zero byte. */
export const isBinary = (data: Uint8Array) => data.subarray(0, CHECK_BYTES).includes(0);

export function splitLines(data: Uint8Array): string[] {
  const lines = new TextDecoder().decode(data).split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

export const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? '' : 's'}`;
