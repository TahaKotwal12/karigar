/**
 * Finds the plan inside a model's answer and checks it. Models often wrap the JSON
 * in a code fence or add a sentence around it, so we look for it instead of
 * demanding a perfect reply.
 */
import * as z from 'zod';
import { newId } from '../ids';
import { MAX_TASKS, type Plan, type Task } from './types';

const CONTROL = /\p{Cc}/u;
const text = (max: number) => z.string().trim().min(1).max(max);

/** The fields of one task as a person or a model writes them. */
export const taskInput = z.object({
  title: text(200),
  description: z.string().trim().max(2000).default(''),
  done_when: z.array(text(500)).min(1).max(20),
  files_hint: z.array(text(300)).max(20).optional(),
});

const planInput = z.object({
  test_command: z
    .string()
    .trim()
    .max(500)
    .refine((value) => !CONTROL.test(value), 'test_command must be one line')
    .nullable()
    .optional(),
  language: z.string().trim().max(60).default(''),
  tasks: z.array(taskInput).min(1).max(MAX_TASKS),
  risks: z.array(text(500)).max(20).optional(),
});

/** Models sometimes write "none" or "null" as text when there is no test command. */
function realCommand(value: string | null | undefined): string | null {
  if (!value || /^(null|none|n\/a|no tests?)$/i.test(value)) return null;
  return value;
}

export type TaskInput = z.infer<typeof taskInput>;

export function toTask(input: TaskInput, id = newId()): Task {
  return {
    id,
    title: input.title,
    description: input.description,
    doneWhen: input.done_when,
    filesHint: input.files_hint ?? [],
    status: 'pending',
    attempts: 0,
  };
}

const MAX_STARTS = 200;

/** Every complete {...} that is valid JSON, in order, skipping braces inside strings. */
function objectsIn(source: string): string[] {
  const found: string[] = [];
  let starts = 0;
  let start = source.indexOf('{');
  while (start >= 0 && starts++ < MAX_STARTS) {
    let depth = 0;
    let inString = false;
    let end = -1;
    for (let i = start; i < source.length && end < 0; i++) {
      const ch = source.charAt(i);
      if (inString) {
        if (ch === '\\') i++;
        else if (ch === '"') inString = false;
      } else if (ch === '"') inString = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) end = i;
    }
    let valid = false;
    if (end >= 0) {
      const candidate = source.slice(start, end + 1);
      try {
        JSON.parse(candidate);
        found.push(candidate);
        valid = true;
      } catch {
        // not JSON: try the next "{"
      }
    }
    start = source.indexOf('{', valid ? end + 1 : start + 1);
  }
  return found;
}

function candidates(answer: string): string[] {
  const found: string[] = [answer.trim()];
  for (const fence of answer.matchAll(/```(?:json)?\s*\n?([\s\S]*?)```/gi)) {
    found.push((fence[1] ?? '').trim());
  }
  found.push(...objectsIn(answer));
  return found;
}

const describe = (error: z.ZodError): string =>
  error.issues
    .slice(0, 5)
    .map(({ path, message }) => `${path.join('.') || 'plan'}: ${message}`)
    .join('; ');

export type ParsedPlan = { ok: true; plan: Plan } | { ok: false; error: string };

/** Never throws: a bad answer comes back as words the model can act on. */
export function parsePlan(answer: string): ParsedPlan {
  const objects: unknown[] = [];
  for (const candidate of candidates(answer)) {
    try {
      const value: unknown = JSON.parse(candidate);
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        objects.push(value);
      }
    } catch {
      // not JSON; try the next place it might be
    }
  }
  if (!objects.length) {
    return {
      ok: false,
      error: 'The answer holds no JSON object. Reply with only the JSON.',
    };
  }
  let firstError = '';
  for (const value of objects) {
    const parsed = planInput.safeParse(value);
    if (parsed.success) {
      const { test_command, language, tasks, risks } = parsed.data;
      return {
        ok: true,
        plan: {
          testCommand: realCommand(test_command),
          language,
          tasks: tasks.map((task) => toTask(task)),
          risks: risks ?? [],
        },
      };
    }
    firstError ||= describe(parsed.error);
  }
  return { ok: false, error: firstError };
}
