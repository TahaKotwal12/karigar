/** A bench task: a tiny project, a request, and tests the model never sees. */
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, win32 } from 'node:path';
import * as z from 'zod';
import { needsApprovalToRead } from '../src/core/safety/ignore';

export class BenchError extends Error {
  override readonly name = 'BenchError';
}

/** Only plain paths inside the task's own folder. */
function isSafePath(path: string): boolean {
  if (!path || path.includes('\\') || path.includes('\0')) return false;
  if (posix.isAbsolute(path) || win32.isAbsolute(path) || path.includes(':'))
    return false;
  return !path.split('/').includes('..') && !needsApprovalToRead(path);
}

const files = z.record(
  z.string().refine(isSafePath, 'not a safe relative path'),
  z.string(),
);

const taskSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().min(1),
  language: z.enum(['typescript', 'python']),
  prompt: z.string().min(1),
  /** Runs the tests. It must pick up the hidden test files too. */
  testCommand: z.string().min(1),
  maxMinutes: z.number().positive(),
  /** How many tests must pass when scoring: the task's own plus the hidden ones. */
  testCount: z.number().int().positive(),
  files,
  /** Written into the temp folder only after the model has finished. */
  hiddenTests: files.default({}),
  /** What `--fake` writes. It is not part of anything sent to a model. */
  solution: files.default({}),
});

export type BenchTask = z.infer<typeof taskSchema>;

export function parseTask(value: unknown): BenchTask {
  const parsed = taskSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  const where = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
  throw new BenchError(`Bad task (check each path and field). ${where.join('; ')}`);
}

export function loadTasks(folder: string): BenchTask[] {
  return readdirSync(folder)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => parseTask(JSON.parse(readFileSync(join(folder, name), 'utf8'))));
}

/** TypeScript tasks run their .ts files directly, which needs Node 22.6 or newer. */
export function nodeCanRun(task: BenchTask, version = process.versions.node): boolean {
  if (task.language !== 'typescript') return true;
  const [major = 0, minor = 0] = version.split('.').map(Number);
  return major > 22 || (major === 22 && minor >= 6);
}

export const isTestFile = (path: string) =>
  /(^|\/)(test[^/]*\.py|[^/]*_test\.py|[^/]*\.test\.[cm]?[jt]s)$/i.test(path);
