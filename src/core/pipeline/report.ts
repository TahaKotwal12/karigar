/**
 * The proof report: what was asked, what was built, and how far it was PROVEN, from the
 * saved run, its stored events and the diff. A pure function: no clock, no disk. The
 * verdict comes from code reading the facts, never from a model's claim.
 */
import { redact as redactShapes } from '../safety/redact';
import type { Redact } from '../errors';
import type { AgentEvent } from '../types';
import { fileStats } from './reportDiff';
import { digest } from './reportEvents';
import { renderMarkdown } from './reportMarkdown';
import {
  reportSchema,
  type ProofReport,
  type TaskEvidence,
  type Verdict,
} from './reportSchema';
import type { Run, Task } from './types';

export { reportSchema, VERDICTS } from './reportSchema';
export type { ProofReport, Verdict } from './reportSchema';

const MAX_DIFF = 200_000;
const MAX_SUMMARY = 1_500;

export interface ReportInput {
  run: Run;
  /** The stored events, oldest first. */
  events: readonly AgentEvent[];
  /** Everything that changed since the run began, as a unified diff. */
  diff?: string | undefined;
  /** The summarizer's text. Missing or empty: a fixed text is written instead. */
  summary?: string | undefined;
  /** Which model each role used (a missing role uses `default`). */
  models?: Readonly<Record<string, string>>;
  /** Hides secrets in every text of the report. */
  redact?: Redact;
}

type Facts = {
  noTests: boolean;
  /** The run ended by itself. A stopped or restored run is not counted as proven. */
  completed: boolean;
  /** What stopped the last helper, such as a used-up limit. */
  trouble?: string | undefined;
  total: number;
  passed: number;
  skipped: number;
  finalPassed: boolean | undefined;
  tamper: boolean;
};

const NO_TESTS = 'No automated tests were run, so nothing here is proven to work.';

/** The four verdicts. The first that fits wins, in this order. */
export function verdictOf(f: Facts): { verdict: Verdict; reason: string } {
  const trouble = !f.completed && f.trouble;
  const early =
    trouble && `The run ended early, because a helper could not go on: ${trouble}`;
  if (f.noTests)
    return {
      verdict: 'UNVERIFIED',
      reason: [early, NO_TESTS].filter(Boolean).join(' '),
    };
  if (f.tamper)
    return {
      verdict: 'FAILED',
      reason:
        'Test files were changed while the code was written, so the test result cannot be trusted.',
    };
  if (!f.completed)
    return {
      verdict: 'FAILED',
      reason: `${early || 'The run did not finish normally (it was stopped or its changes were put back).'} Nothing is counted as proven. ${f.passed} of ${f.total} tasks had passed.`,
    };
  if (f.finalPassed === true && f.total > 0 && f.passed === f.total)
    return {
      verdict: 'VERIFIED',
      reason:
        'Every task passed and the final check of the whole project passed, run by Karigar itself.',
    };
  if (
    f.finalPassed === true &&
    f.skipped > 0 &&
    f.passed + f.skipped === f.total &&
    f.passed > 0
  )
    return {
      verdict: 'PARTIAL',
      reason: `${f.skipped} of ${f.total} tasks were skipped. The rest passed and the final check passed.`,
    };
  const why =
    f.finalPassed === undefined
      ? 'The final check of the whole project did not run.'
      : f.finalPassed
        ? 'Some tasks did not pass.'
        : 'The final check of the whole project failed.';
  return { verdict: 'FAILED', reason: `${why} ${f.passed} of ${f.total} tasks passed.` };
}

/** Plain words made only from facts, used when no model summary is available. */
export function fallbackSummary(r: {
  verdict: Verdict;
  reason: string;
  passed: number;
  total: number;
  retries: number;
  files: number;
  warnings: number;
}): string {
  const lead: Record<Verdict, string> = {
    VERIFIED: 'The work was proven by tests that Karigar ran itself.',
    PARTIAL: 'Only part of the work was finished.',
    UNVERIFIED: 'Not proven.',
    FAILED: 'The work did not pass its checks.',
  };
  const retries =
    r.retries === 0
      ? 'No retries were needed.'
      : r.retries === 1
        ? '1 retry was used.'
        : `${r.retries} retries were used.`;
  const check =
    r.warnings > 0
      ? `Check the ${r.warnings} warning(s) by hand.`
      : 'Look through the changed files by hand.';
  // The reason may already give the task count: say it once.
  const counts = r.reason.includes('tasks passed')
    ? ''
    : r.verdict === 'UNVERIFIED'
      ? ` ${r.passed} of ${r.total} tasks were finished, but nothing checked them.`
      : ` ${r.passed} of ${r.total} tasks passed.`;
  return `${lead[r.verdict]} ${r.reason}${counts} ${r.files} file(s) changed. ${retries} ${check}`;
}

const restoreText = (start?: string) =>
  start
    ? 'To undo everything this run changed, press Restore next to "Before the run started" under "Go back" in the pipeline view. Karigar asks first. Your own edits made since are put back too.'
    : 'No checkpoint from before the run was kept. Use "Go back" in the pipeline view to return to a later one.';

function evidence(task: Task, d: ReturnType<typeof digest>): TaskEvidence {
  const found = d.tasks.get(task.id);
  const runs = found?.runs ?? [];
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    attempts: task.attempts,
    doneWhen: task.doneWhen,
    retries: found?.retries ?? [],
    ...(runs[0] && { before: runs[0] }),
    ...(runs.length > 1 &&
      runs.at(-1) && { after: runs.at(-1) as NonNullable<TaskEvidence['before']> }),
    ...(found?.reviewer && { reviewer: found.reviewer }),
  };
}

/** Hides secrets in every text of the report, whatever field it is in. */
function hide<T>(value: T, redact: Redact): T {
  if (typeof value === 'string') return redact(value) as T;
  if (Array.isArray(value)) return value.map((v) => hide(v, redact)) as T;
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, hide(v, redact)]),
    ) as T;
  return value;
}

export function buildReport(input: ReportInput): {
  report: ProofReport;
  markdown: string;
} {
  const { run, events } = input;
  const redact = input.redact ?? redactShapes;
  const tasks = run.plan?.tasks ?? [];
  const d = digest(events, new Map(tasks.map((t) => [t.id, t.title])));
  const rawDiff = input.diff ?? '';
  const files = fileStats(rawDiff);
  const passed = tasks.filter((t) => t.status === 'passed').length;
  const skipped = tasks.filter((t) => t.status === 'skipped').length;
  const testCommand = run.testCommand ?? run.plan?.testCommand ?? null;
  const { verdict, reason } = verdictOf({
    noTests: !testCommand || run.unverified === true,
    completed: run.status === 'completed',
    trouble: d.trouble,
    total: tasks.length,
    passed,
    skipped,
    finalPassed: d.final?.passed,
    tamper: run.warnings.some((w) => w.kind === 'tamper'),
  });
  const retries = tasks.reduce((n, t) => n + Math.max(0, t.attempts - 1), 0);
  const summary =
    input.summary?.trim() ||
    fallbackSummary({
      verdict,
      reason,
      passed,
      total: tasks.length,
      retries,
      files: files.length,
      warnings: run.warnings.length,
    });
  const modelOf = (role: string) =>
    input.models?.[role] ?? input.models?.['default'] ?? 'default model';
  const roles = d.usage.map((u) => ({ ...u, model: modelOf(u.role) }));
  const known = roles.every((u) => u.costUsd !== null);

  const raw: ProofReport = {
    version: 1,
    runId: run.id,
    verdict,
    verdictReason: reason,
    summary,
    requirement: run.requirement,
    status: run.status,
    startedAt: run.startedAt,
    ...(run.finishedAt !== undefined && { finishedAt: run.finishedAt }),
    testCommand,
    tasks: tasks.map((t) => evidence(t, d)),
    files,
    tests: { ...(d.first && { before: d.first }), ...(d.final && { after: d.final }) },
    warnings: run.warnings.map(({ kind, message }) => ({ kind, message })),
    usage: {
      roles,
      tokens: roles.reduce((n, u) => n + u.tokens, 0),
      costUsd: known ? roles.reduce((n, u) => n + (u.costUsd ?? 0), 0) : null,
      estimated: d.estimated,
    },
    timeline: d.timeline,
    checkpoints: {
      ...(run.startCheckpoint && { start: run.startCheckpoint }),
      ids: run.checkpoints,
    },
    restore: restoreText(run.startCheckpoint),
    diff: rawDiff,
    diffTruncated: false,
  };
  // Parsed so what is returned is exactly what report.json will hold.
  // Secrets are hidden first and the cut comes after, so a key cannot be cut into a
  // piece that no longer looks like one.
  const hidden = hide(raw, redact);
  const report = reportSchema.parse({
    ...hidden,
    summary: hidden.summary.slice(0, MAX_SUMMARY),
    diff: hidden.diff.slice(0, MAX_DIFF),
    diffTruncated: hidden.diff.length > MAX_DIFF,
  });
  return { report, markdown: renderMarkdown(report) };
}
