/** The proof report as data (report.json). The shape is checked so a saved one can be trusted. */
import * as z from 'zod';

export const VERDICTS = ['VERIFIED', 'PARTIAL', 'UNVERIFIED', 'FAILED'] as const;
export type Verdict = (typeof VERDICTS)[number];

const testRun = z.strictObject({
  command: z.string(),
  passed: z.boolean(),
  exitCode: z.number().nullable(),
  outputTail: z.string(),
});

const taskEvidence = z.strictObject({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  attempts: z.number(),
  doneWhen: z.array(z.string()),
  retries: z.array(z.strictObject({ attempt: z.number(), reason: z.string() })),
  before: testRun.optional(),
  after: testRun.optional(),
  reviewer: z.enum(['APPROVE', 'CHANGES_NEEDED']).optional(),
});

export const reportSchema = z.strictObject({
  version: z.literal(1),
  runId: z.string(),
  verdict: z.enum(VERDICTS),
  /** One plain sentence on why the verdict is what it is. */
  verdictReason: z.string(),
  summary: z.string(),
  requirement: z.string(),
  status: z.string(),
  startedAt: z.number(),
  finishedAt: z.number().optional(),
  testCommand: z.string().nullable(),
  tasks: z.array(taskEvidence),
  files: z.array(
    z.strictObject({ path: z.string(), added: z.number(), removed: z.number() }),
  ),
  tests: z.strictObject({ before: testRun.optional(), after: testRun.optional() }),
  warnings: z.array(z.strictObject({ kind: z.string(), message: z.string() })),
  usage: z.strictObject({
    roles: z.array(
      z.strictObject({
        role: z.string(),
        model: z.string(),
        tokens: z.number(),
        /** null: the price of the model is not known. */
        costUsd: z.number().nullable(),
      }),
    ),
    tokens: z.number(),
    costUsd: z.number().nullable(),
    estimated: z.boolean(),
  }),
  timeline: z.array(z.string()),
  checkpoints: z.strictObject({ start: z.string().optional(), ids: z.array(z.string()) }),
  restore: z.string(),
  diff: z.string(),
  diffTruncated: z.boolean(),
});

export type ProofReport = z.infer<typeof reportSchema>;
export type TestRun = z.infer<typeof testRun>;
export type TaskEvidence = z.infer<typeof taskEvidence>;
