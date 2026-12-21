/**
 * Writes the proof report of a run that has ended: asks the summarizer role for the
 * plain-words summary (a fixed text is used when it fails), builds report.json and
 * report.md, and saves them beside the run. Nothing here may fail the run itself.
 */
import type { AgentEvent } from '../types';
import { buildReport, type ProofReport } from './report';
import { runRole } from './roleRunner';
import type { OrchestratorDeps } from './orchestrator';
import type { Run } from './types';

const bullets = (lines: string[]) =>
  lines.length ? lines.map((l) => `- ${l}`).join('\n') : 'none';

/** What the summarizer's prompt needs, from the facts of the first report. */
export function summaryValues(r: ProofReport): Record<string, string> {
  const retries = r.tasks.reduce((n, t) => n + Math.max(0, t.attempts - 1), 0);
  const lastRun = r.tests.after ?? r.tasks.at(-1)?.after ?? r.tasks.at(-1)?.before;
  return {
    requirement: r.requirement,
    verdict: `${r.verdict}: ${r.verdictReason}`,
    task_table: bullets(
      r.tasks.map(
        (t) =>
          `${t.title}: ${t.status}, ${t.attempts} attempt(s), reviewer ${t.reviewer ?? 'n/a'}`,
      ),
    ),
    retries: String(retries),
    verify_output: lastRun?.outputTail.slice(-1500) || '(no test output)',
    files_changed: bullets(
      r.files.slice(0, 30).map((f) => `${f.path} (+${f.added} -${f.removed})`),
    ),
    warnings: bullets(r.warnings.map((w) => `${w.kind}: ${w.message}`)),
  };
}

/** The model's summary, or undefined when it cannot be had (never throws). */
const SUMMARY_TIMEOUT_MS = 60_000;

export async function summarise(
  deps: Pick<OrchestratorDeps, 'roles' | 'roleDeps' | 'summaryTimeoutMs'>,
  first: ProofReport,
  signal: AbortSignal,
  collect: AgentEvent[],
): Promise<string | undefined> {
  const profile = deps.roles['summarizer'];
  if (!profile || signal.aborted) return undefined;
  // A slow or silent model must not keep a finished run open.
  const limit = new AbortController();
  const stop = () => limit.abort();
  signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, deps.summaryTimeoutMs ?? SUMMARY_TIMEOUT_MS);
  try {
    // Its events only go to the report (for the cost), not to the screen.
    const result = await runRole(
      profile,
      summaryValues(first),
      deps.roleDeps((event) => collect.push(event)),
      limit.signal,
    );
    return result.status === 'completed' ? result.summary.trim() || undefined : undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}

export async function writeProofReport(
  deps: OrchestratorDeps,
  run: Run,
  signal: AbortSignal,
): Promise<void> {
  const stored = await deps.store.events(run.id);
  let diff: string | undefined;
  try {
    diff = await deps.diffOf?.(run.startCheckpoint);
  } catch {
    // The report is still useful without the diff.
  }
  const base = {
    run,
    diff,
    ...(deps.models && { models: deps.models }),
    ...(deps.redact && { redact: deps.redact }),
  };
  const first = buildReport({ ...base, events: stored }).report;
  const extra: AgentEvent[] = [];
  const summary = await summarise(deps, first, signal, extra);
  const { report, markdown } = buildReport({
    ...base,
    events: [...stored, ...extra],
    summary,
  });
  await deps.store.saveReport(run.id, report, markdown);
}
