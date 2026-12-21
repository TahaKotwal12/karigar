import * as z from 'zod';
import { documentKind } from '../documents/read';
import { dropCopiedMarks } from '../safety/injection';
import {
  BROKEN_TEXT,
  commitWrite,
  isUnsavable,
  MARKS_REMOVED,
  isRefusal,
  openForWrite,
  refusal,
} from './commitWrite';
import { likeBefore } from './textFormat';
import { defineTool, fail } from './types';

export const writeFileTool = defineTool({
  name: 'write_file',
  description:
    'Create a file, or replace all of its content. The user sees the change and approves it. ' +
    'To change part of an existing file, use edit_file.',
  risk: 'write',
  inputSchema: z.strictObject({
    path: z.string().min(1).describe('File path relative to the workspace'),
    content: z.string().max(2_000_000).describe('The complete new content'),
  }),
  async run({ path, content }, context) {
    if (isUnsavable(content)) return fail(BROKEN_TEXT);
    const kind = documentKind(path);
    if (kind === 'docx' || kind === 'xlsx' || kind === 'pdf') {
      return fail(`"${path}" would not open as plain text. Use create_document.`);
    }
    if (kind) {
      return fail(`"${path}" cannot be made. Make a .docx, .xlsx or .pdf instead.`);
    }
    const target = await openForWrite(context, path);
    if (isRefusal(target)) return refusal(target);
    const { before } = target;
    const clean = dropCopiedMarks(content, before ?? '');
    const after = before === null ? clean : likeBefore(before, clean);
    const outcome = await commitWrite(context, path, target, after);
    if (!outcome.ok || clean === content) return outcome;
    return { ...outcome, content: outcome.content + MARKS_REMOVED };
  },
});
