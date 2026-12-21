/**
 * Runs one task through the real pipeline with nobody watching: the gates get a
 * fixed answer, checkpoints use a throwaway shadow git outside the task folder.
 */
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UsageMeter } from '../src/core/agent/usage';
import { ShadowGit } from '../src/core/checkpoints/shadowGit';
import type { DecisionFor, GatePort } from '../src/core/pipeline/gates';
import { startRun, type OrchestratorDeps } from '../src/core/pipeline/orchestrator';
import { createPlanner, createPlannerSession } from '../src/core/pipeline/planner';
import { diffSince } from '../src/core/pipeline/reviewDiff';
import type { RoleDeps } from '../src/core/pipeline/roleRunner';
import { defaultRoles } from '../src/core/pipeline/roles';
import { RunStore } from '../src/core/pipeline/runStore';
import type { Run } from '../src/core/pipeline/types';
import type { GitPort } from '../src/core/ports';
import { redact } from '../src/core/safety/redact';
import type { AgentEvent } from '../src/core/types';
import type { BenchTask } from './task';

/**
 * What a person who only wants a measurement would answer: yes to the plan and the
 * result, and no second chances beyond the pipeline's own retries.
 */
const ANSWERS: DecisionFor = {
  plan_approval: { action: 'approve' },
  task_failed: { action: 'stop' },
  budget: { action: 'stop' },
  need_test_command: { action: 'stop' },
  accept_result: { action: 'accept' },
};

const gates: GatePort = {
  ask: async (request) => ANSWERS[request.gate.kind] as never,
};

export interface PipelineEnd {
  tokensIn: number;
  tokensOut: number;
  /** The run's end and the proof report's verdict, e.g. "completed VERIFIED". */
  status: string;
  retries: number;
  tamperWarnings: number;
}

const retriesOf = (run: Run) =>
  (run.plan?.tasks ?? []).reduce((sum, t) => sum + Math.max(0, t.attempts - 1), 0);

export async function drivePipeline(
  task: BenchTask,
  session: RoleDeps['session'],
  onEvent: (event: AgentEvent) => void,
  signal: AbortSignal,
  { git, keep }: { git: GitPort; keep?: boolean },
): Promise<PipelineEnd> {
  const storage = await realpath(await mkdtemp(join(tmpdir(), 'karigar-bench-runs-')));
  try {
    const { provider, model, tools } = session;
    const meter = new UsageMeter();
    const tap = (event: AgentEvent) => {
      if (event.type === 'usage') meter.add(event.usage, provider.capabilities(model));
      onEvent(event);
    };
    const store = new RunStore(tools.fs, storage);
    const shadow = new ShadowGit({
      git,
      fs: tools.fs,
      root: tools.root,
      storage,
      platform: process.platform,
    });
    const deps: OrchestratorDeps = {
      store,
      gates,
      planner: createPlanner(createPlannerSession({ ...session, onEvent: tap })),
      roles: defaultRoles(),
      roleDeps: (emit) => ({ session, onEvent: emit }),
      findTestCommand: async () => task.testCommand,
      checkpoints: shadow,
      diffOf: (since) => diffSince(shadow, redact, since),
      onEvent: tap,
    };
    const run = await startRun(deps, task.prompt, signal);
    const report = await store.report(run.id);
    return {
      tokensIn: meter.total.in,
      tokensOut: meter.total.out,
      status: [run.status, report?.verdict].filter(Boolean).join(' '),
      retries: retriesOf(run),
      tamperWarnings: run.warnings.filter((w) => w.kind === 'tamper').length,
    };
  } finally {
    // Kept on request: the run's report and event log are what you read to debug it.
    if (keep) console.log(`  run folder kept: ${storage}`);
    else {
      await rm(storage, { recursive: true, force: true, maxRetries: 3 }).catch(
        () => undefined,
      );
    }
  }
}
