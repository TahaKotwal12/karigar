/** The project's own instructions, read from the workspace root. */
import { KarigarError } from '../errors';
import type { FileSystemPort } from '../ports';
import { confine, type Confined } from '../safety/confinement';
import { loadIgnore, needsApprovalToRead } from '../safety/ignore';
import { isBinary } from '../tools/access';

export const RULE_FILES = ['KARIGAR.md', 'AGENTS.md', 'CLAUDE.md', '.karigarrules'];
const MAX_FILE_CHARS = 16_000;
const MAX_TOTAL_CHARS = 40_000;
const MAX_BYTES = 1024 * 1024;

export interface Rules {
  text: string;
  /** The files that were used. */
  files: string[];
  warnings: string[];
}

/** A link must not smuggle a hidden file into what is sent to the model. */
async function linkProblem(
  fs: FileSystemPort,
  root: string,
  { requested, relative }: Confined,
): Promise<string | undefined> {
  if (needsApprovalToRead(relative)) return 'it leads to a file that holds secrets';
  if (requested === relative) return undefined;
  const ignore = await loadIgnore(fs, root);
  return ignore.isIgnored(relative)
    ? 'it leads to a file the ignore rules hide'
    : undefined;
}

/** The content, a reason to skip it, or undefined when there is no such file. */
async function readRule(
  fs: FileSystemPort,
  root: string,
  name: string,
  platform: NodeJS.Platform | undefined,
): Promise<{ text: string } | { skipped: string } | undefined> {
  try {
    const confined = await confine(fs, root, name, { platform });
    const { absolute } = confined;
    const hidden = await linkProblem(fs, root, confined);
    if (hidden) return { skipped: hidden };
    const info = await fs.stat(absolute);
    if (!info) return undefined;
    if (info.type !== 'file') return { skipped: 'it is not a file' };
    if (info.size > MAX_BYTES) return { skipped: 'it is over 1 MB' };
    const data = await fs.readFile(absolute);
    if (isBinary(data)) return { skipped: 'it is not text' };
    return { text: new TextDecoder().decode(data).trim() };
  } catch (error) {
    // A link out of the workspace, or a locked file, must not stop the task.
    if (error instanceof KarigarError) return { skipped: error.userMessage };
    throw error;
  }
}

export async function loadRules(
  fs: FileSystemPort,
  root: string,
  platform?: NodeJS.Platform,
  maxChars = MAX_TOTAL_CHARS,
): Promise<Rules> {
  const parts: string[] = [];
  const files: string[] = [];
  const warnings: string[] = [];
  let room = Math.min(maxChars, MAX_TOTAL_CHARS);

  for (const name of RULE_FILES) {
    const rule = await readRule(fs, root, name, platform);
    if (!rule) continue;
    if ('skipped' in rule) {
      warnings.push(`${name} was not used: ${rule.skipped}`);
      continue;
    }
    if (!rule.text) continue;
    if (room <= 0) {
      warnings.push(`${name} was left out: the rules are already too long.`);
      continue;
    }
    const limit = Math.min(MAX_FILE_CHARS, room);
    if (rule.text.length > limit) warnings.push(`${name} is long and was cut short.`);
    const text = rule.text.slice(0, limit);
    room -= text.length;
    parts.push(`### From ${name}\n${text}`);
    files.push(name);
  }
  return { text: parts.join('\n\n'), files, warnings };
}

/**
 * What replaces the rules in a folder the user has not trusted: nothing is read,
 * and if there are rules files the user is told why they are not used.
 */
export async function untrustedRules(
  fs: FileSystemPort,
  root: string,
  platform?: NodeJS.Platform,
): Promise<Rules> {
  const present: string[] = [];
  for (const name of RULE_FILES) {
    try {
      const where = await confine(fs, root, name, { platform });
      if ((await fs.stat(where.absolute))?.type === 'file') present.push(name);
    } catch {
      // A name that cannot be looked at is simply not there.
    }
  }
  const warnings = present.length
    ? [
        `${present.join(', ')} not used: this folder is not trusted, so its rules are not given to the model. Trust the folder to use them.`,
      ]
    : [];
  return { text: '', files: [], warnings };
}
