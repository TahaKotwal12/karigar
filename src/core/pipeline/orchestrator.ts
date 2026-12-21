/**
 * Drives a whole run (docs/PIPELINE.md): plan, Gate 1, tasks one by one, the gates
 * when a task fails or the budget ends, a final full test run, Gate 2.
 *
 * The run is a small state machine: every pass of the loop looks at `run.status`,
 * does the one step that status needs, saves the run, and moves on. Because the
 * position lives in the saved run, the same loop can pick a run up again after a
 * reload (resume is added in T24d). Pass or fail of a task comes from `runTask`.
 */
import { AbortedError, KarigarError, type Redact } from '../errors';
import type { AgentEvent } from '../types';
import type { ToolContext } from '../tools/types';
import type { GatePort } from './gates';
import { commandProblem, gateStep } from './runGates';
import type { PlanResult } from './planner';
import type { RoleDeps } from './roleRunner';
import type { RoleProfile } from './roles';
import { PAUSE, canMoveRun, isRunFinished, moveRun, waitAtGate } from './runState';
import type { OpenRun, RunStore } from './runStore';
import { runTask, type TaskOutcome } from './taskEngine';
import { type Gate, type Run, type RunStatus, type Task, type Warning } from './types';
import { writeProofReport } from './reportWriter';
import { runVerification } from './verify';

export interface OrchestratorDeps {
  store: RunStore;
  planner: { plan(requirement: string, signal: AbortSignal): Promise<PlanResult> };
  gates: GatePort;
  roles: Readonly<Record<string, RoleProfile>>;
  /** Builds what roles need; every event the roles send must go to `emit`. */
  roleDeps(emit: (event: AgentEvent) => void): RoleDeps;
  /** The test command from the setting or from looking at the project. */
  findTestCommand(): Promise<string | undefined>;
  /** Developer attempts per task before the gate; default 3. */
  maxRetries?: number;
  /** 0 means no limit. */
  budget?: { maxTokens: number; maxCostUsd: number };
  spent?(): { tokens: number; costUsd: number };
  checkpoints?: ToolContext['checkpoints'];
  restore?(checkpointId: string, signal?: AbortSignal): Promise<void>;
  /** What changed since the run began (`since` is its start checkpoint); undefined if unknown. */
  diffOf?(since?: string): Promise<string | undefined>;
  testGlobs?: readonly string[];
  cwd?: string;
  timeoutSec?: number;
  /** For the screen; the run's own event log always gets every event. */
  onEvent?(event: AgentEvent): void;
  now?(): number;
  /** Which model each role used, for the proof report (`default` for the rest). */
  models?: Readonly<Record<string, string>>;
  /** How long the summarizer may take at the end of a run; default 60 s. */
  summaryTimeoutMs?: number;
  /** Hides secrets in the proof report. */
  redact?: Redact;
}

const DEFAULT_RETRIES = 3;

class RunDriver {
  limited: boolean;

  constructor(
    readonly deps: OrchestratorDeps,
    public run: Run,
    readonly open: OpenRun,
    readonly signal: AbortSignal,
    private readonly resumed = false,
  ) {
    const budget = deps.budget;
    this.limited = !!budget && (budget.maxTokens > 0 || budget.maxCostUsd > 0);
  }

  // ---- small helpers ------------------------------------------------------------

  private now = () => (this.deps.now ?? Date.now)();

  emit = (event: AgentEvent): void => {
    this.open.events.write(event);
    this.deps.onEvent?.(event);
  };

  async save(next: Run): Promise<void> {
    // Only believe a state once it is on disk: a failed save must not look like progress.
    await this.deps.store.save(next);
    this.run = next;
  }

  async warn(kind: Warning['kind'], message: string, taskId?: string) {
    const known = this.run.warnings.some((w) => w.message === message && w.kind === kind);
    if (known) return;
    this.emit({ type: 'warning', message });
    const warning: Warning = { kind, message, ...(taskId && { taskId }) };
    await this.save({ ...this.run, warnings: [...this.run.warnings, warning] });
  }

  async go(status: RunStatus): Promise<void> {
    await this.save(moveRun(this.run, status, this.now()));
  }

  private get paused(): boolean {
    return this.signal.aborted && this.signal.reason === PAUSE;
  }

  async finish(status: 'completed' | 'stopped' | 'failed'): Promise<void> {
    // Closing the program must not end the run: keep what is saved, add nothing.
    if (this.paused && status !== 'completed') return this.open.events.flush();
    const to = canMoveRun(this.run.status, status) ? status : 'stopped';
    await this.go(to);
    await this.open.events.flush();
    this.emit({ type: 'run_finished', status: to });
    await this.open.events.flush();
    await this.writeReport();
  }

  /** The proof report must never make a finished run look unfinished. */
  private async writeReport(): Promise<void> {
    try {
      await writeProofReport(this.deps, this.run, this.signal);
    } catch {
      this.deps.onEvent?.({
        type: 'warning',
        message:
          'The proof report could not be written. Check your free disk space. The changes themselves are not affected.',
      });
    }
  }

  async stop(reason: string): Promise<void> {
    if (this.paused) return this.open.events.flush();
    await this.warn('other', reason);
    await this.finish('stopped');
  }

  private async askAt(gate: Gate): Promise<void> {
    await this.save(waitAtGate(this.run, gate));
  }

  /** `start` marks the snapshot that "go back" returns to; saved in the same step. */
  async checkpoint(label: string, start = false): Promise<void> {
    const taken = await this.deps.checkpoints?.snapshot(label, this.signal);
    if (taken?.id) {
      this.emit({ type: 'checkpoint_created', checkpointId: taken.id, label });
      await this.save({
        ...this.run,
        checkpoints: [...this.run.checkpoints, taken.id],
        ...(start && { startCheckpoint: taken.id }),
      });
    }
    if (taken?.warning) await this.warn('other', taken.warning);
  }

  private over(): string | undefined {
    const { budget, spent } = this.deps;
    if (!this.limited || !budget || !spent) return undefined;
    const used = spent();
    if (budget.maxTokens > 0 && used.tokens >= budget.maxTokens) {
      return `The token limit for this run (${budget.maxTokens}) was reached.`;
    }
    if (budget.maxCostUsd > 0 && used.costUsd >= budget.maxCostUsd) {
      return `The money limit for this run ($${budget.maxCostUsd}) was reached.`;
    }
    return undefined;
  }

  // ---- the loop -----------------------------------------------------------------

  async drive(): Promise<Run> {
    try {
      // A resumed run is the same run: the screen already has its timeline.
      if (!this.resumed) this.emit({ type: 'run_started' });
      while (!isRunFinished(this.run.status)) {
        if (this.signal.aborted) throw new AbortedError();
        await this.step();
      }
    } catch (error) {
      if (!isRunFinished(this.run.status)) await this.recover(error);
    }
    return this.run;
  }

  private async recover(error: unknown): Promise<void> {
    if (this.paused) return this.open.events.flush();
    if (error instanceof AbortedError) {
      await this.finish('stopped');
      return;
    }
    const why =
      error instanceof KarigarError
        ? error.userMessage
        : 'Something unexpected went wrong. Start a new run.';
    await this.warn('other', `The run stopped. ${why}`);
    await this.finish('failed');
  }

  private step(): Promise<void> {
    switch (this.run.status) {
      case 'planning':
        return this.planStep();
      case 'running':
        return this.taskStep();
      case 'verifying':
        return this.finalStep();
      default:
        return this.gateStep();
    }
  }

  // ---- planning and Gate 1 --------------------------------------------------------

  private async planStep(): Promise<void> {
    const result = await this.deps.planner.plan(this.run.requirement, this.signal);
    if (result.status === 'stopped') return this.stop('Planning was stopped.');
    if (result.status !== 'planned') {
      const why =
        result.status === 'waiting'
          ? `The planner asked a question the run cannot answer: ${result.question}`
          : result.status === 'invalid'
            ? result.message
            : result.userMessage;
      await this.warn('other', why);
      return this.finish('failed');
    }
    this.run = { ...this.run, plan: result.plan };
    await this.askAt({ kind: 'plan_approval' });
  }

  // ---- the tasks -------------------------------------------------------------------

  private nextTask(): Task | undefined {
    return this.run.plan?.tasks.find(
      (t) => t.status !== 'passed' && t.status !== 'skipped',
    );
  }

  async setTask(task: Task): Promise<void> {
    const plan = this.run.plan;
    if (!plan) return;
    const tasks = plan.tasks.map((t) => (t.id === task.id ? task : t));
    await this.save({ ...this.run, plan: { ...plan, tasks } });
  }

  private async taskStep(): Promise<void> {
    const task = this.nextTask();
    if (!task) return this.go('verifying');
    const command = await this.resolveCommand();
    if (!command && !this.run.unverified) {
      return this.askAt({ kind: 'need_test_command' });
    }
    const limit = this.over();
    if (limit) return this.askAt({ kind: 'budget', explanation: limit });

    const outcome = await runTask(
      task,
      {
        roles: this.deps.roles,
        roleDeps: this.deps.roleDeps(this.emit),
        requirement: this.run.requirement,
        ...(command && { command }),
        ...(this.run.unverified && { allowUnverified: true }),
        // At least one try: 0 retries must not mean "build nothing".
        maxAttempts: task.attempts + Math.max(1, this.deps.maxRetries ?? DEFAULT_RETRIES),
        stopIf: () => this.over(),
        onTask: (t) => this.setTask(t),
        ...(this.deps.testGlobs && { testGlobs: this.deps.testGlobs }),
        ...(this.deps.cwd && { cwd: this.deps.cwd }),
        ...(this.deps.timeoutSec && { timeoutSec: this.deps.timeoutSec }),
        ...(this.deps.checkpoints && { checkpoints: this.deps.checkpoints }),
        ...(this.deps.diffOf && {
          diffOf: () =>
            this.deps.diffOf?.(this.run.startCheckpoint) ?? Promise.resolve(undefined),
        }),
      },
      this.signal,
    );
    await this.afterTask(outcome);
  }

  /** The command chosen for this run, found once and then kept. */
  private async resolveCommand(): Promise<string | undefined> {
    if (this.run.testCommand) return this.run.testCommand;
    if (this.run.unverified) return undefined;
    const candidate =
      (await this.deps.findTestCommand()) ?? this.run.plan?.testCommand ?? undefined;
    const found = candidate && !commandProblem(candidate) ? candidate.trim() : undefined;
    if (found) await this.save({ ...this.run, testCommand: found });
    return found;
  }

  private async afterTask(outcome: TaskOutcome): Promise<void> {
    await this.setTask(outcome.task);
    const known = new Set(this.run.warnings.map((w) => `${w.kind}:${w.message}`));
    const fresh = outcome.warnings.filter((w) => !known.has(`${w.kind}:${w.message}`));
    await this.save({
      ...this.run,
      warnings: [...this.run.warnings, ...fresh],
      checkpoints: [...this.run.checkpoints, ...outcome.checkpoints],
    });
    if (outcome.status === 'passed') return;
    if (outcome.status === 'stopped') return this.stop('The run was stopped.');
    if (outcome.reason === 'budget_reached') {
      return this.askAt({ kind: 'budget', explanation: outcome.message });
    }
    if (outcome.reason === 'needs_test_command')
      return this.askAt({ kind: 'need_test_command' });
    await this.askAt({
      kind: 'task_failed',
      taskId: outcome.task.id,
      attempts: outcome.task.attempts,
      explanation: outcome.message,
    });
  }

  // ---- the final check and Gate 2 -----------------------------------------------------

  private async finalStep(): Promise<void> {
    const { plan } = this.run;
    const tasks = plan?.tasks ?? [];
    const passed = tasks.filter((t) => t.status === 'passed').length;
    const skipped = tasks.filter((t) => t.status === 'skipped').length;
    let result: boolean | null = null;
    let detail = 'No automated tests were run, so this result is UNVERIFIED.';
    const command = this.run.testCommand;
    const roleDeps = this.deps.roleDeps(this.emit);
    if (command && !this.run.unverified) {
      this.emit({ type: 'verify_started', command });
      const final = await runVerification(
        {
          id: 'final',
          title: 'Whole project',
          description: '',
          doneWhen: [],
          filesHint: [],
          status: 'verifying',
          attempts: 0,
        },
        {
          signal: this.signal,
          registry: roleDeps.session.registry,
          tools: roleDeps.session.tools,
          command,
          ...(this.deps.cwd && { cwd: this.deps.cwd }),
          ...(this.deps.timeoutSec && { timeoutSec: this.deps.timeoutSec }),
        },
      );
      this.emit({
        type: 'verify_result',
        command,
        passed: final.status === 'passed',
        exitCode: final.exitCode,
        outputTail: final.output.slice(-2000),
      });
      result = final.status === 'passed';
      detail = `Final check of the whole project: ${final.summary}`;
    }
    await this.checkpoint('end of run');
    const part = skipped > 0 ? `, ${skipped} skipped` : '';
    await this.askAt({
      kind: 'accept_result',
      summary: `${passed} of ${tasks.length} tasks passed${part}. ${detail}`,
      passed: result,
    });
  }

  private gateStep(): Promise<void> {
    return gateStep(this);
  }
}

export { planProblem } from './runGates';

/** Runs a run from where its saved status says it is, until it finishes. */
export function driveRun(
  deps: OrchestratorDeps,
  open: OpenRun,
  signal: AbortSignal,
  resumed = false,
): Promise<Run> {
  return new RunDriver(deps, open.run, open, signal, resumed).drive();
}

/** Makes a new run for a requirement and drives it. */
export async function startRun(
  deps: OrchestratorDeps,
  requirement: string,
  signal: AbortSignal,
): Promise<Run> {
  const open = await deps.store.create(requirement);
  return driveRun(deps, open, signal);
}
