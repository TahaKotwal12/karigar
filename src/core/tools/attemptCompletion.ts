import * as z from 'zod';
import { defineTool } from './types';

export const attemptCompletionTool = defineTool({
  name: 'attempt_completion',
  description:
    'Finish the task. The summary is shown to the user: say what changed, how it was checked and what is not done.',
  risk: 'none',
  inputSchema: z.strictObject({ summary: z.string().trim().min(1).max(20_000) }),
  async run({ summary }) {
    return {
      ok: true,
      content: 'Task marked as finished.',
      signal: { type: 'complete', summary },
    };
  },
});
