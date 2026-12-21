/** Plain Node text search: no ripgrep. */
import * as z from 'zod';
import { AbortedError, FileSystemError } from '../errors';
import { needsApprovalToRead } from '../safety/ignore';
import { isBinary, openPath, plural, splitLines, type Target } from './access';
import { fileFilter, matcher, type Matcher } from './matchLines';
import { defineTool, fail, ok, type ToolContext } from './types';
import { printable, walk } from './walk';

const MAX_MATCHES = 100;
const CONTEXT = 2;
const MAX_FILE = 2 * 1024 * 1024;
/** Counted before the glob, so a filter matching nothing cannot walk for ever. */
const MAX_FILES = 20_000;
const MAX_LINE = 300;
const MAX_OUTPUT = 100 * 1024;
const TIME_BUDGET_MS = 10_000;

interface Search {
  find: Matcher;
  deadline: number;
  now: () => number;
  blocks: string[];
  matches: number;
  size: number;
  tooLarge: number;
  unreadable: number;
  envSkipped: boolean;
}

type Unsearched = 'env' | 'binary' | 'large' | 'unreadable';

const WHY: Record<Unsearched, string> = {
  env: 'is an env file, which search_files never opens. Use read_file, which asks the user.',
  binary: 'is a binary file, not text.',
  large: 'is too large to search (over 2 MB). Use read_file with a line range.',
  unreadable: 'cannot be opened. Continue without it.',
};

/** One file's matches, each marked ">" among its neighbours. */
function block(name: string, lines: string[], hits: number[]): string {
  const marked = new Set(hits);
  const out = [printable(name)];
  let next = 0;
  for (const hit of hits) {
    const from = Math.max(next, hit - CONTEXT);
    if (next && from > next) out.push('  ...');
    next = Math.max(next, Math.min(lines.length, hit + CONTEXT + 1));
    for (let i = from; i < next; i++) {
      const line = (lines[i] ?? '').slice(0, MAX_LINE);
      out.push(`${marked.has(i) ? '>' : ' '} ${i + 1} | ${line}`);
    }
  }
  return out.join('\n');
}

async function readText(
  context: ToolContext,
  file: { absolute: string; relative: string },
): Promise<string[] | Unsearched> {
  // Searching must not be a way to read passwords without being asked.
  if (needsApprovalToRead(file.relative)) return 'env';
  try {
    const info = await context.fs.stat(file.absolute);
    if (info?.type !== 'file') return 'unreadable';
    if (info.size > MAX_FILE) return 'large';
    const data = await context.fs.readFile(file.absolute);
    return isBinary(data) ? 'binary' : splitLines(data);
  } catch (error) {
    if (error instanceof FileSystemError) return 'unreadable';
    throw error;
  }
}

/** False when the pattern did not finish in time. */
function collect(search: Search, name: string, lines: string[]): boolean {
  // One extra, to know whether anything was left out.
  const wanted = MAX_MATCHES - search.matches + 1;
  const hits = search.find(lines, wanted, search.deadline - search.now());
  if (!hits) return false;
  const kept = hits.slice(0, MAX_MATCHES - search.matches);
  if (kept.length) {
    const text = block(name, lines, kept);
    search.blocks.push(text);
    search.size += text.length;
  }
  search.matches += hits.length;
  return true;
}

function note(search: Search, why: Unsearched): void {
  if (why === 'large') search.tooLarge++;
  if (why === 'unreadable') search.unreadable++;
  if (why === 'env') search.envSkipped = true;
}

function report(search: Search, stopped: string): string {
  const { tooLarge, unreadable } = search;
  const notes = [
    search.matches > MAX_MATCHES &&
      'only the first 100 matches are shown; narrow the pattern, path or glob',
    stopped,
    tooLarge > 0 && `skipped ${plural(tooLarge, 'file')} too large to search`,
    unreadable > 0 &&
      `${unreadable} ${unreadable === 1 ? 'file or folder' : 'files or folders'} could not be opened`,
    search.envSkipped && '.env files were not searched',
  ].filter(Boolean);
  const body = search.blocks.join('\n\n') || 'No matches.';
  return notes.length ? `${body}\n\n[${notes.join('. ')}.]` : body;
}

const SLOW = 'That pattern or glob is too slow to match. Use a simpler one.';

/** The report, or a reason the whole search failed. */
async function searchFolder(
  context: ToolContext,
  start: Target,
  search: Search,
  glob: string | undefined,
) {
  const passes = glob ? fileFilter(glob) : () => true;
  const skip = start.relative ? start.relative.length + 1 : 0;
  let stopped = '';
  let seen = 0;
  const unreadable = () => void search.unreadable++;
  for await (const entry of walk(context, start, Infinity, unreadable)) {
    if (context.signal?.aborted) throw new AbortedError();
    if (search.now() >= search.deadline) stopped = 'stopped: the search took too long';
    else if (++seen > MAX_FILES) stopped = 'stopped early; search a subfolder';
    if (stopped) break;
    if (entry.type !== 'file' || entry.isSymlink) continue;
    const wanted = passes(entry.relative.slice(skip));
    if (wanted === undefined) return fail(SLOW);
    if (!wanted) continue;
    const lines = await readText(context, entry);
    if (typeof lines === 'string') note(search, lines);
    else if (!collect(search, entry.relative, lines)) {
      if (search.now() < search.deadline) return fail(SLOW);
      stopped = 'stopped: the search took too long';
    }
    if (search.size > MAX_OUTPUT) stopped = 'stopped because the output got too long';
    if (stopped || search.matches > MAX_MATCHES) break;
  }
  return ok(report(search, stopped));
}

export const searchFilesTool = defineTool({
  name: 'search_files',
  description:
    'Search the text of files (case-sensitive). Shows up to 100 matches, marked ">", with 2 lines around each. ' +
    'Ignored, binary, very large and .env files are skipped.',
  risk: 'read',
  inputSchema: z.strictObject({
    pattern: z.string().min(1).max(500).describe('Text to find'),
    path: z.string().min(1).optional().describe('File or folder to search in'),
    glob: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe('Only files like "*.ts", or "sub/*.ts" counted from path'),
    regex: z.boolean().optional().describe('Treat pattern as a regular expression'),
  }),
  async run({ pattern, path = '.', glob, regex = false }, context) {
    const find = matcher(pattern, regex);
    if (!find) {
      return fail(
        `"${pattern}" is not a valid regular expression. Fix it or set regex to false.`,
      );
    }
    const target = await openPath(context, path);
    if (typeof target === 'string') return fail(target);

    const now = context.now ?? Date.now;
    const search: Search = {
      find,
      now,
      deadline: now() + TIME_BUDGET_MS,
      blocks: [],
      matches: 0,
      size: 0,
      tooLarge: 0,
      unreadable: 0,
      envSkipped: false,
    };
    if (target.info.type !== 'file') {
      return searchFolder(context, target, search, glob);
    }
    // One named file: say why it was not searched instead of "No matches".
    const lines = await readText(context, target);
    if (typeof lines === 'string') return fail(`"${path}" ${WHY[lines]}`);
    return collect(search, target.relative, lines) ? ok(report(search, '')) : fail(SLOW);
  },
});
