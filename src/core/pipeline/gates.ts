/**
 * The places where a run waits for a person (docs/PIPELINE.md). A `GatePort` shows
 * a gate and resolves with the person's decision; the screen (T25) implements it.
 * The run is saved with its gate before asking, so a reload can ask again.
 */
import type { GateKind } from '../types';
import type { TaskInput } from './planSchema';
import type { Gate, Plan } from './types';

export type PlanDecision = { action: 'approve'; plan?: Plan } | { action: 'cancel' };

export type TaskFailedDecision =
  | { action: 'retry' }
  | { action: 'edit'; changes: Partial<TaskInput> }
  | { action: 'skip' }
  | { action: 'stop' };

/** Continuing lifts the limit for the rest of this run. */
export type BudgetDecision = { action: 'continue' } | { action: 'stop' };

export type CommandDecision =
  { action: 'command'; command: string } | { action: 'unverified' } | { action: 'stop' };

export type AcceptDecision = { action: 'accept' } | { action: 'restore' };

export interface DecisionFor {
  plan_approval: PlanDecision;
  task_failed: TaskFailedDecision;
  budget: BudgetDecision;
  need_test_command: CommandDecision;
  accept_result: AcceptDecision;
}

export interface GateRequest<G extends Gate = Gate> {
  /** New each time the gate is shown, so an answer can be matched to its question. */
  gateId: string;
  gate: G;
}

export interface GatePort {
  /** Rejects with AbortedError when the signal aborts. */
  ask<K extends Gate['kind']>(
    request: GateRequest<Extract<Gate, { kind: K }>>,
    signal: AbortSignal,
  ): Promise<DecisionFor[K]>;
}

export const gateKind = (gate: Gate): GateKind =>
  gate.kind === 'task_failed' ? 'retries_exhausted' : gate.kind;

/** What the person is asked, in plain words. */
export function gateMessage(gate: Gate): string {
  switch (gate.kind) {
    case 'plan_approval':
      return 'Check the plan. You can change, remove or add tasks before anything is built.';
    case 'task_failed':
      return `A task did not pass after ${gate.attempts} attempt${gate.attempts === 1 ? '' : 's'}. ${gate.explanation} Retry it, change it, skip it or stop.`;
    case 'budget':
      return `${gate.explanation} Stop here, or carry on without the limit.`;
    case 'need_test_command':
      return 'No command to run the tests was found. Give one, or go on without automated tests (the result will be marked UNVERIFIED).';
    case 'accept_result':
      return `${gate.summary} Accept the result, or go back to how things were before.`;
  }
}
