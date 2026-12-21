/**
 * Messages between the extension and the pipeline view. Both sides check what
 * arrives and drop anything else. Answers to a gate travel as `{ action, ... }`;
 * the extension checks them against the gate that is open (core/pipeline/gateDecisions).
 */
import * as z from 'zod';
import './protocol'; // sets the zod options the view needs

const id = z.string().min(1).max(200);

const toHost = z.discriminatedUnion('type', [
  /** The view has (re)loaded: send the runs and the run on screen. */
  z.strictObject({ type: z.literal('pipeline_ready') }),
  z.strictObject({
    type: z.literal('pipeline_start'),
    requirement: z.string().trim().min(1).max(100_000),
  }),
  /** The answer to the gate with this id. */
  z.strictObject({
    type: z.literal('pipeline_answer'),
    gateId: id,
    decision: z.looseObject({ action: z.string().max(40) }),
  }),
  z.strictObject({ type: z.literal('pipeline_stop') }),
  z.strictObject({ type: z.literal('pipeline_resume'), runId: id }),
  z.strictObject({ type: z.literal('pipeline_list') }),
  /** Go back to a checkpoint of this run. */
  z.strictObject({ type: z.literal('pipeline_restore'), runId: id, checkpointId: id }),
  /** The user's answer on a tool approval card inside the run. */
  z.strictObject({
    type: z.literal('pipeline_decide'),
    id,
    approved: z.boolean(),
    reason: z.string().max(1000).optional(),
    edited: z.string().max(100_000).optional(),
    always: z.boolean().optional(),
  }),
  z.strictObject({ type: z.literal('pipeline_view_diff'), id }),
  /** Send the proof report of this run (when the Report tab opens). */
  z.strictObject({ type: z.literal('pipeline_report'), runId: id }),
  /** Open report.md of this run in the editor. */
  z.strictObject({ type: z.literal('pipeline_open_report'), runId: id }),
]);

const text = z.string().max(100_000);

export const runStatusSchema = z.enum([
  'planning',
  'awaiting_plan_approval',
  'running',
  'awaiting_decision',
  'verifying',
  'completed',
  'stopped',
  'failed',
]);

const taskView = z.looseObject({
  id,
  title: z.string(),
  description: text,
  doneWhen: z.array(z.string()),
  filesHint: z.array(z.string()),
  status: z.string(),
  attempts: z.number(),
});

/** A run as the screen needs it (what is saved in state.json). */
export const runViewSchema = z.looseObject({
  id,
  requirement: text,
  status: runStatusSchema,
  plan: z
    .looseObject({
      testCommand: z.string().nullable(),
      language: z.string(),
      tasks: z.array(taskView),
      risks: z.array(z.string()),
    })
    .optional(),
  gate: z.looseObject({ kind: z.string() }).optional(),
  testCommand: z.string().optional(),
  unverified: z.boolean().optional(),
  warnings: z.array(
    z.looseObject({ kind: z.string(), message: text, taskId: z.string().optional() }),
  ),
  checkpoints: z.array(z.string()),
  startCheckpoint: z.string().optional(),
  startedAt: z.number(),
  finishedAt: z.number().optional(),
});

/** The proof report as the Report tab needs it (the full file is report.json). */
export const reportViewSchema = z.looseObject({
  runId: id,
  verdict: z.enum(['VERIFIED', 'PARTIAL', 'UNVERIFIED', 'FAILED']),
  verdictReason: z.string(),
  summary: z.string(),
  requirement: z.string(),
  status: z.string(),
  tasks: z.array(
    z.looseObject({
      id,
      title: z.string(),
      status: z.string(),
      attempts: z.number(),
      reviewer: z.string().optional(),
    }),
  ),
  files: z.array(
    z.looseObject({ path: z.string(), added: z.number(), removed: z.number() }),
  ),
  warnings: z.array(z.looseObject({ kind: z.string(), message: z.string() })),
  usage: z.looseObject({
    tokens: z.number(),
    costUsd: z.number().nullable(),
    estimated: z.boolean(),
  }),
  checkpoints: z.looseObject({ start: z.string().optional(), ids: z.array(z.string()) }),
  diff: z.string().max(250_000),
  diffTruncated: z.boolean(),
});

const toWebview = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('pipeline_runs'),
    runs: z.array(
      z.strictObject({
        id,
        requirement: z.string().max(500),
        status: runStatusSchema,
        startedAt: z.number(),
        finishedAt: z.number().optional(),
      }),
    ),
    failed: z.boolean().optional(),
  }),
  /** The run on screen as last saved. `active` is true while a driver works on it. */
  z.strictObject({
    type: z.literal('pipeline_run'),
    run: runViewSchema,
    active: z.boolean(),
  }),
  /** One more event of the run, for lanes, messages and totals. */
  z.strictObject({
    type: z.literal('pipeline_event'),
    runId: id,
    event: z.looseObject({ type: z.string() }),
  }),
  /** The run waits for an answer to this gate. */
  z.strictObject({
    type: z.literal('pipeline_gate'),
    runId: id,
    gateId: id,
    kind: z.string(),
    message: z.string(),
  }),
  /** The answer to `pipeline_report`: the report, or `missing` when there is none yet. */
  z.strictObject({
    type: z.literal('pipeline_report'),
    runId: id,
    report: reportViewSchema.optional(),
    failed: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal('pipeline_notice'),
    level: z.enum(['info', 'warning', 'error']),
    text: z.string().max(2_000),
    fix: z.string().max(2_000).optional(),
  }),
]);

export type PipelineToHost = z.infer<typeof toHost>;
export type PipelineToWebview = z.infer<typeof toWebview>;
export type RunView = z.infer<typeof runViewSchema>;
export type ReportView = z.infer<typeof reportViewSchema>;
export type RunSummary = Extract<
  PipelineToWebview,
  { type: 'pipeline_runs' }
>['runs'][number];

export const parsePipelineToHost = (data: unknown): PipelineToHost | undefined =>
  toHost.safeParse(data).data;

export const parsePipelineToWebview = (data: unknown): PipelineToWebview | undefined =>
  toWebview.safeParse(data).data;
