/**
 * What happens at each gate: ask the person, then apply their decision to the run.
 * A decision that cannot be applied (a broken plan, a bad command) leaves the gate
 * open with a warning, so the person is asked again.
 */
import { AbortedError } from '../errors';
import { newId } from '../ids';
import type { AgentEvent } from '../types';
import { gateKind, gateMessage } from './gates';
import { editTask } from './planEdit';
import { moveTask } from './runState';
import {
  MAX_TASKS,
  type Plan,
  type Run,
  type RunStatus,
  type Task,
  type Warning,
} from './types';
import type { OrchestratorDeps } from './orchestrator';

/** What the gate steps need from the driver of the run. */
export interface GateHost {
  readonly run: Run;
  readonly deps: OrchestratorDeps;
  readonly signal: AbortSignal;
  limited: boolean;
  emit(event: AgentEvent): void;
  save(next: Run): Promise<void>;
  warn(kind: Warning['kind'], message: string, taskId?: string): Promise<void>;
  go(status: RunStatus): Promise<void>;
  finish(status: 'completed' | 'stopped' | 'failed'): Promise<void>;
  stop(reason: string): Promise<void>;
  checkpoint(label: string, start?: boolean): Promise<void>;
  setTask(task: Task): Promise<void>;
}

const MAX_COMMAND = 500;

/** A test command must be one short line; used for every source of a command. */
export function commandProblem(command: string): string | undefined {
  if (!command.trim() || command.length > MAX_COMMAND || /[\r\n]/.test(command)) {
    return 'The test command must be one short line.';
  }
  return undefined;
}

/** Checks a plan the person edited at Gate 1; undefined means it is fine. */
export function planProblem(plan: Plan): string | undefined {
  if (plan.tasks.length < 1 || plan.tasks.length > MAX_TASKS) {
    return `A plan needs 1 to ${MAX_TASKS} tasks.`;
  }
  if (plan.tasks.some((t) => t.doneWhen.length === 0)) {
    return 'Every task needs at least one check.';
  }
  if (new Set(plan.tasks.map((t) => t.id)).size !== plan.tasks.length) {
    return 'Two tasks have the same id.';
  }
  return undefined;
}

export async function gateStep(host: GateHost): Promise<void> {
  const gate = host.run.gate;
  if (!gate) throw new AbortedError();
  const gateId = newId();
  host.emit({
    type: 'gate_waiting',
    gateId,
    kind: gateKind(gate),
    message: gateMessage(gate),
  });
  switch (gate.kind) {
    case 'plan_approval':
      return onPlan(host, await host.deps.gates.ask({ gateId, gate }, host.signal));
    case 'task_failed':
      return onFailed(
        host,
        gate.taskId,
        await host.deps.gates.ask({ gateId, gate }, host.signal),
      );
    case 'budget':
      return onBudget(host, await host.deps.gates.ask({ gateId, gate }, host.signal));
    case 'need_test_command':
      return onCommand(host, await host.deps.gates.ask({ gateId, gate }, host.signal));
    case 'accept_result':
      return onAccept(host, await host.deps.gates.ask({ gateId, gate }, host.signal));
  }
}

export async function onPlan(
  host: GateHost,
  decision: { action: string; plan?: Plan },
): Promise<void> {
  if (decision.action !== 'approve') return host.stop('The plan was not approved.');
  const plan = decision.plan ?? host.run.plan;
  const problem = plan ? planProblem(plan) : 'There is no plan.';
  if (!plan || problem) {
    await host.warn('other', problem ?? 'There is no plan.');
    return; // the gate stays, so the person is asked again
  }
  // Every task starts fresh, whatever the edited plan says.
  const tasks = plan.tasks.map((t) => ({
    ...t,
    status: 'pending' as const,
    attempts: 0,
  }));
  await host.save({ ...host.run, plan: { ...plan, tasks } });
  // Snapshot first: a crash between the two steps asks the plan question again
  // instead of running without a way back.
  await host.checkpoint('start of run', true);
  await host.go('running');
}

export async function onFailed(
  host: GateHost,
  taskId: string,
  decision: { action: string; changes?: object },
): Promise<void> {
  const plan = host.run.plan;
  const task = plan?.tasks.find((t) => t.id === taskId);
  if (!plan || !task) return host.stop('That task is no longer in the plan.');
  if (decision.action === 'retry') {
    await host.go('running');
  } else if (decision.action === 'skip') {
    await host.setTask(moveTask(task, 'skipped'));
    await host.go('running');
  } else if (decision.action === 'edit') {
    const edited = editTask(plan, taskId, decision.changes ?? {});
    if (!edited.ok) {
      await host.warn('other', edited.message);
      return; // ask again
    }
    await host.save({ ...host.run, plan: edited.plan });
    const changed = edited.plan.tasks.find((t) => t.id === taskId);
    if (changed && changed.status === 'failed')
      await host.setTask(moveTask(changed, 'pending'));
    await host.go('running');
  } else {
    await host.stop('The run was stopped at a failed task.');
  }
}

export async function onBudget(
  host: GateHost,
  decision: { action: string },
): Promise<void> {
  if (decision.action !== 'continue')
    return host.stop('The run was stopped at the budget limit.');
  host.limited = false;
  await host.warn(
    'budget',
    'The budget limit was lifted by you for the rest of this run.',
  );
  await host.go('running');
}

export async function onCommand(
  host: GateHost,
  decision: { action: string; command?: string },
): Promise<void> {
  if (decision.action === 'unverified') {
    await host.save({ ...host.run, unverified: true });
    await host.warn(
      'unverified',
      'You chose to go without automated tests: the result is UNVERIFIED.',
    );
    return host.go('running');
  }
  const command = decision.command?.trim() ?? '';
  if (decision.action !== 'command')
    return host.stop('The run was stopped: no test command.');
  const bad = commandProblem(command);
  if (bad) {
    await host.warn('other', bad);
    return; // ask again
  }
  await host.save({ ...host.run, testCommand: command });
  await host.go('running');
}

export async function onAccept(
  host: GateHost,
  decision: { action: string },
): Promise<void> {
  if (decision.action === 'accept') return host.finish('completed');
  const first = host.run.startCheckpoint;
  if (host.deps.restore && first) {
    await host.deps.restore(first, host.signal);
    return host.stop('You went back to how the project was before this run.');
  }
  await host.warn(
    'other',
    'There is no start-of-run checkpoint to go back to. Undo with your own git, or by hand.',
  );
  return host.finish('stopped');
}
