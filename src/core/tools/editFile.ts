import * as z from 'zod';
import {
  BROKEN_TEXT,
  commitWrite,
  isUnsavable,
  MARKS_REMOVED,
  isRefusal,
  openForWrite,
  refusal,
} from './commitWrite';
import { applyEdits } from './editApply';
import { defineTool, fail } from './types';

export const editFileTool = defineTool({
  name: 'edit_file',
  description:
    'Change parts of a file. Each "search" must match exactly one place; copy it from the file ' +
    'without line numbers. Either every edit is applied or none. The user approves the change.',
  risk: 'write',
  inputSchema: z.strictObject({
    path: z.string().min(1).describe('File path relative to the workspace'),
    edits: z
      .array(
        z.strictObject({
          search: z.string().max(200_000).describe('Exact text to find'),
          replace: z.string().max(200_000).describe('Text to put there'),
        }),
      )
      .min(1)
      .max(50),
  }),
  async run({ path, edits }, context) {
    if (edits.some((e) => isUnsavable(e.search) || isUnsavable(e.replace))) {
      return fail(BROKEN_TEXT);
    }
    const target = await openForWrite(context, path);
    if (isRefusal(target)) return refusal(target);
    if (target.before === null) {
      return fail(`"${path}" does not exist. Use write_file to create it.`);
    }
    const result = applyEdits(target.before, edits);
    if (!result.ok) return fail(result.message);
    const outcome = await commitWrite(context, path, target, result.text);
    if (!outcome.ok) return outcome;
    const loose = result.loose
      ? ' Matched while ignoring spacing: check the result.'
      : '';
    const marks = result.unmarked ? MARKS_REMOVED : '';
    return { ...outcome, content: outcome.content + loose + marks };
  },
});
