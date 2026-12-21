/**
 * The allowed moves of a Run and of its Tasks (docs/PIPELINE.md, Statuses). Pure
 * functions: they return a new object and never touch the disk. A move that is not
 * on the list is a bug in the caller, so it throws instead of quietly continuing.
 */
import { PipelineStateError } from '../errors';
import type { Gate, Run, RunStatus, Task, TaskStatus } from './types';

export const RUN_MOVES: Record<RunStatus, readonly RunStatus[]> = {
  planning: ['awaiting_plan_approval', 'stopped', 'failed'],
  awaiting_plan_approval: ['planning', 'running', 'stopped'],
  running: ['verifying', 'awaiting_decision', 'completed', 'stopped', 'failed'],
  verifying: ['running', 'awaiting_decision', 'completed', 'stopped', 'failed'],
  awaiting_decision: ['running', 'verifying', 'completed', 'stopped', 'failed'],
  completed: [],
  stopped: [],
  failed: [],
};

export const TASK_MOVES: Record<TaskStatus, readonly TaskStatus[]> = {
  pending: ['architecting', 'skipped'],
  architecting: ['testing', 'failed', 'skipped'],
  testing: ['developing', 'failed', 'skipped'],
  // Verify may find the code fine and go straight to review; a failure goes back.
  developing: ['verifying', 'failed', 'skipped'],
  verifying: ['reviewing', 'developing', 'failed', 'skipped'],
  reviewing: ['passed', 'developing', 'failed', 'skipped'],
  // A person may send a failed task round again, from the start or from the code.
  failed: ['pending', 'developing', 'skipped'],
  passed: [],
  skipped: [],
};

/** Statuses where the run waits for a person. */
const WAITING: readonly RunStatus[] = ['awaiting_plan_approval', 'awaiting_decision'];

/**
 * The reason to abort with when the program is closing, not the person stopping: the
 * run is left as it was saved, so it can be resumed.
 */
export const PAUSE = 'karigar:pause';

export const isRunFinished = (status: RunStatus) => RUN_MOVES[status].length === 0;
export const canMoveRun = (from: RunStatus, to: RunStatus) =>
  RUN_MOVES[from].includes(to);
export const canMoveTask = (from: TaskStatus, to: TaskStatus) =>
  TASK_MOVES[from].includes(to);

/** The status a run has while it waits at this gate. */
export const statusForGate = (gate: Gate): RunStatus =>
  gate.kind === 'plan_approval' ? 'awaiting_plan_approval' : 'awaiting_decision';

/** Moves on. Leaving a waiting status clears the gate; waiting needs `waitAtGate`. */
export function moveRun(run: Run, to: RunStatus, now: number): Run {
  if (!canMoveRun(run.status, to) || WAITING.includes(to)) {
    throw new PipelineStateError('illegal_move');
  }
  const next: Run = { ...run, status: to };
  delete next.gate;
  if (isRunFinished(to)) next.finishedAt = now;
  return next;
}

/** Stops the run at a gate until a person decides. */
export function waitAtGate(run: Run, gate: Gate): Run {
  const to = statusForGate(gate);
  if (!canMoveRun(run.status, to)) throw new PipelineStateError('illegal_move');
  return { ...run, status: to, gate };
}

export function moveTask(task: Task, to: TaskStatus): Task {
  if (!canMoveTask(task.status, to)) throw new PipelineStateError('illegal_move');
  // A new Developer attempt is counted when it starts.
  const attempts = to === 'developing' ? task.attempts + 1 : task.attempts;
  return { ...task, status: to, attempts };
}

const IN_STEP: readonly TaskStatus[] = [
  'architecting',
  'testing',
  'developing',
  'verifying',
  'reviewing',
];

/**
 * After a crash: a task caught in the middle of a step starts again from the top.
 * Its attempts stay, so the retry limit still counts what was already tried.
 * This is not a normal move, so it is not in TASK_MOVES.
 */
export const rewindTask = (task: Task): Task =>
  IN_STEP.includes(task.status) ? { ...task, status: 'pending' } : task;
