import { driveRun, type OrchestratorDeps } from './orchestrator';
import { writeProofReport } from './reportWriter';
import { isRunFinished, moveRun, rewindTask } from './runState';
import type { Run } from './types';

/**
 * Carries on a saved run after the program was closed or crashed. state.json is saved
 * after every step, so it says where the run was; events.jsonl is only the history
 * (it keeps growing, and a damaged line in it does not matter). A role that was
 * running starts again; a gate that was open is shown again. A finished run (done, or
 * stopped by the person) is given back as it is.
 */
export async function resumeRun(
  deps: OrchestratorDeps,
  runId: string,
  signal: AbortSignal,
): Promise<Run> {
  const open = await deps.store.load(runId);
  const { run } = open;
  if (isRunFinished(run.status)) {
    // The program may have died after the run ended but before its report was saved.
    if (!(await deps.store.report(runId))) {
      await writeProofReport(deps, run, signal).catch(() => undefined);
    }
    return run;
  }
  // The files may have changed since: check again before asking to accept them.
  if (run.gate?.kind === 'accept_result') {
    open.run = moveRun(run, 'verifying', (deps.now ?? Date.now)());
    await deps.store.save(open.run);
    return driveRun(deps, open, signal, true);
  }
  const tasks = run.plan?.tasks ?? [];
  const cut = tasks.filter((t) => rewindTask(t) !== t);
  if (run.plan && cut.length > 0) {
    const names = cut.map((t) => t.title).join(', ');
    const message = `The run was interrupted, so ${names} was started again.`;
    const next: Run = {
      ...run,
      plan: { ...run.plan, tasks: tasks.map(rewindTask) },
      warnings: run.warnings.some((w) => w.message === message)
        ? run.warnings
        : [...run.warnings, { kind: 'other', message }],
    };
    await deps.store.save(next);
    open.run = next;
  }
  return driveRun(deps, open, signal, true);
}
