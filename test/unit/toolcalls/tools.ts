import * as z from 'zod';
import type { ToolSpec } from '../../../src/core/types';

const tool = (name: string, shape: z.ZodRawShape): ToolSpec => ({
  name,
  description: `Does ${name}`,
  inputSchema: z.object(shape),
  risk: 'read',
});

export const TOOLS: ToolSpec[] = [
  tool('read_file', {
    path: z.string().describe('File to read'),
    startLine: z.number().int().optional(),
  }),
  tool('write_file', { path: z.string(), content: z.string() }),
  tool('edit_file', {
    path: z.string(),
    edits: z.array(z.object({ search: z.string(), replace: z.string() })),
  }),
  tool('list_files', { path: z.string(), recursive: z.boolean().optional() }),
  tool('ask_followup_question', {
    question: z.string(),
    options: z.array(z.string()).optional(),
  }),
];
