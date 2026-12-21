import * as z from 'zod';
import { defineTool } from './types';

export const askFollowupTool = defineTool({
  name: 'ask_followup_question',
  description:
    'Ask the user a question when something is unclear or risky. The task pauses until they answer.',
  risk: 'none',
  inputSchema: z.strictObject({
    question: z.string().trim().min(1).max(4000),
    options: z
      .array(z.string().min(1).max(300))
      .max(6)
      .optional()
      .describe('Suggested answers'),
  }),
  async run({ question, options }) {
    return {
      ok: true,
      content: 'Waiting for the user to answer.',
      signal: { type: 'ask', question, ...(options?.length && { options }) },
    };
  },
});
