/** Checks a saved run before it is trusted: a file on disk may be old, cut or edited. */
import * as z from 'zod';
import { MAX_TASKS, type Run } from './types';

const text = z.string().max(100_000);
const short = z.string().max(2_000);

const taskSchema = z.strictObject({
  id: z.string().min(1).max(100),
  title: short,
  description: text,
  doneWhen: z.array(short).max(50),
  filesHint: z.array(short).max(100),
  status: z.enum([
    'pending',
    'architecting',
    'testing',
    'developing',
    'verifying',
    'reviewing',
    'passed',
    'failed',
    'skipped',
  ]),
  attempts: z.number().int().min(0).max(1000),
});

export const planSchema = z.strictObject({
  testCommand: z.string().max(2_000).nullable(),
  language: short,
  tasks: z.array(taskSchema).max(MAX_TASKS),
  risks: z.array(short).max(50),
});

const gateSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('plan_approval') }),
  z.strictObject({
    kind: z.literal('task_failed'),
    taskId: z.string().max(100),
    attempts: z.number().int().min(0),
    explanation: text,
  }),
  z.strictObject({ kind: z.literal('budget'), explanation: text }),
  z.strictObject({ kind: z.literal('need_test_command') }),
  z.strictObject({
    kind: z.literal('accept_result'),
    summary: text,
    passed: z.boolean().nullable(),
  }),
]);

const warningSchema = z.strictObject({
  kind: z.enum(['tamper', 'skipped', 'budget', 'unverified', 'guard', 'other']),
  message: text,
  taskId: z.string().max(100).optional(),
});

const runShape = z.strictObject({
  id: z.string().min(1).max(100),
  requirement: text,
  status: z.enum([
    'planning',
    'awaiting_plan_approval',
    'running',
    'awaiting_decision',
    'verifying',
    'completed',
    'stopped',
    'failed',
  ]),
  plan: planSchema.optional(),
  gate: gateSchema.optional(),
  testCommand: z.string().max(2_000).optional(),
  unverified: z.boolean().optional(),
  startCheckpoint: z.string().max(200).optional(),
  warnings: z.array(warningSchema).max(1_000),
  checkpoints: z.array(z.string().max(200)).max(1_000),
  startedAt: z.number(),
  finishedAt: z.number().optional(),
});

const WAITING = ['awaiting_plan_approval', 'awaiting_decision'];
const FINISHED = ['completed', 'stopped', 'failed'];

/** The parts must agree with each other, not only be valid one by one. */
const runSchema = runShape.superRefine((run, ctx) => {
  const problem = (message: string) => ctx.addIssue({ code: 'custom', message });
  const waiting = WAITING.includes(run.status);
  if (waiting !== (run.gate !== undefined))
    problem('a run has a gate exactly when it waits');
  if (run.gate?.kind === 'plan_approval' && run.status !== 'awaiting_plan_approval') {
    problem('the plan gate belongs to awaiting_plan_approval');
  }
  if (FINISHED.includes(run.status) !== (run.finishedAt !== undefined)) {
    problem('a run has a finish time exactly when it is finished');
  }
  const ids = run.plan?.tasks.map((task) => task.id) ?? [];
  if (new Set(ids).size !== ids.length) problem('task ids must be different');
});

/** The file as written: the version lets a later release read or refuse an old one. */
export const STATE_VERSION = 1;
export const stateFileSchema = z.strictObject({
  version: z.literal(STATE_VERSION),
  run: runSchema,
});

export function parseRun(value: unknown): Run | undefined {
  const parsed = stateFileSchema.safeParse(value);
  if (!parsed.success) return undefined;
  // Fails to compile if the schema and the Run type ever drift apart.
  const run: Run = parsed.data.run;
  return run;
}
