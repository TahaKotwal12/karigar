import * as z from 'zod';
import { documentKind, documentText } from '../documents/read';
import { DocumentError } from '../errors';
import { needsApprovalToRead } from '../safety/ignore';
import { isBinary, openPath, plural, splitLines, type Target } from './access';
import { defineTool, fail, ok, type ToolContext } from './types';

const MAX_LINES = 2000;
const MAX_BYTES = 100 * 1024;
/** Larger files are not loaded into memory at all. */
const MAX_FILE = 10 * 1024 * 1024;

const encoder = new TextEncoder();

function render(lines: string[], first: number, last: number): string {
  const shown: string[] = [];
  let bytes = 0;
  let number = first;
  for (; number <= last && shown.length < MAX_LINES; number++) {
    const line = `${number} | ${lines[number - 1] ?? ''}`;
    bytes += encoder.encode(line).length + 1;
    if (bytes > MAX_BYTES) {
      if (shown.length) break;
      // Cut by bytes: one letter can be several.
      const head = encoder.encode(line).subarray(0, MAX_BYTES);
      shown.push(new TextDecoder().decode(head));
      shown.push(`[truncated: line ${number} is too long to show in full]`);
      number++;
      break;
    }
    shown.push(line);
  }
  if (number <= last) {
    shown.push(
      `[truncated: showing lines ${first}-${number - 1} of ${lines.length}. ` +
        `Call read_file with startLine=${number} for more.]`,
    );
  }
  return shown.join('\n');
}

/** True when the user said yes, or no yes is needed. */
async function mayRead(context: ToolContext, target: Target): Promise<boolean> {
  const { requested, relative } = target;
  if (![requested, relative].some(needsApprovalToRead)) return true;
  const decision = await context.approval.request(
    {
      kind: 'read',
      path: relative,
      reason:
        'This file usually holds passwords or keys, which would be sent to the model.',
      toolUseId: context.toolUseId,
    },
    context.signal,
  );
  return decision.approved;
}

export const readFileTool = defineTool({
  name: 'read_file',
  description:
    'Read a text file, or the words of a Word, Excel, PowerPoint or PDF file. Lines come back numbered ("12 | text"); the numbers are not part of the file. ' +
    'At most 2000 lines or 100 KB per call: use startLine and endLine for more.',
  risk: 'read',
  inputSchema: z.strictObject({
    path: z.string().min(1).describe('File path relative to the workspace'),
    startLine: z.int().min(1).optional().describe('First line to read, from 1'),
    endLine: z.int().min(1).optional().describe('Last line to read'),
  }),
  async run({ path, startLine = 1, endLine }, context) {
    if (endLine !== undefined && endLine < startLine) {
      return fail('endLine must not be smaller than startLine.');
    }
    const target = await openPath(context, path);
    if (typeof target === 'string') return fail(target);
    if (target.info.type === 'directory') {
      return fail(`"${path}" is a folder. Use list_files for folders.`);
    }
    if (target.info.size > MAX_FILE) {
      return fail(
        `"${path}" is too large to read (over 10 MB). Try search_files on a smaller file.`,
      );
    }
    if (!(await mayRead(context, target))) {
      return fail(`The user did not allow reading "${path}". Continue without it.`);
    }
    let data = await context.fs.readFile(target.absolute);
    if (documentKind(target.relative)) {
      try {
        const words = await documentText(target.relative, data, context.pdf);
        data = encoder.encode(words);
      } catch (error) {
        if (error instanceof DocumentError) return fail(error.userMessage);
        throw error;
      }
    } else if (isBinary(data)) {
      return fail(`"${path}" is a binary file, not text, so it cannot be read.`);
    }
    const lines = splitLines(data);
    if (!lines.length) return ok('(the file is empty)');
    if (startLine > lines.length) {
      return fail(`"${path}" only has ${plural(lines.length, 'line')}.`);
    }
    return ok(render(lines, startLine, Math.min(endLine ?? lines.length, lines.length)));
  },
});
