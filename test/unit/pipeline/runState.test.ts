import { describe, expect, it } from 'vitest';
import { PipelineStateError } from '../../../src/core/errors';
import {
  RUN_MOVES,
  TASK_MOVES,
  canMoveRun,
  canMoveTask,
  isRunFinished,
  moveRun,
  moveTask,
  statusForGate,
  waitAtGate,
} from '../../../src/core/pipeline/runState';
import type {
  Gate,
  Run,
  RunStatus,
  Task,
  TaskStatus,
} from '../../../src/core/pipeline/types';

const RUN_STATUSES = Object.keys(RUN_MOVES) as RunStatus[];
const TASK_STATUSES = Object.keys(TASK_MOVES) as TaskStatus[];

const run = (status: RunStatus, extra: Partial<Run> = {}): Run => ({
  id: 'r1',
  requirement: 'add sum',
  status,
  warnings: [],
  checkpoints: [],
  startedAt: 1,
  ...extra,
});
const task = (status: TaskStatus, attempts = 0): Task => ({
  id: 't1',
  title: 'Add sum',
  description: '',
  doneWhen: ['works'],
  filesHint: [],
  status,
  attempts,
});

describe('run moves', () => {
  it('lists every status from docs/PIPELINE.md and nothing else', () => {
    expect(RUN_STATUSES.sort()).toEqual(
      [
        'planning',
        'awaiting_plan_approval',
        'running',
        'awaiting_decision',
        'verifying',
        'completed',
        'stopped',
        'failed',
      ].sort(),
    );
  });

  it.each(RUN_STATUSES.flatMap((from) => RUN_STATUSES.map((to) => [from, to] as const)))(
    'from %s to %s follows the table',
    (from, to) => {
      const allowed = RUN_MOVES[from].includes(to);
      expect(canMoveRun(from, to)).toBe(allowed);
      const waiting = to === 'awaiting_plan_approval' || to === 'awaiting_decision';
      if (allowed && !waiting) expect(moveRun(run(from), to, 5).status).toBe(to);
      else expect(() => moveRun(run(from), to, 5)).toThrow(PipelineStateError);
    },
  );

  it('never leaves a finished status', () => {
    for (const status of ['completed', 'stopped', 'failed'] as const) {
      expect(isRunFinished(status)).toBe(true);
      expect(RUN_MOVES[status]).toEqual([]);
    }
  });

  it('records when the run finished and only then', () => {
    expect(moveRun(run('running'), 'completed', 99).finishedAt).toBe(99);
    expect(moveRun(run('running'), 'verifying', 99).finishedAt).toBeUndefined();
  });

  it('does not change the run it was given', () => {
    const before = run('running');
    moveRun(before, 'stopped', 1);
    expect(before.status).toBe('running');
  });

  it('says in plain words that the move was illegal', () => {
    try {
      moveRun(run('completed'), 'running', 1);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(PipelineStateError);
      expect((error as PipelineStateError).code).toBe('illegal_move');
      expect((error as PipelineStateError).userMessage).toContain('does not follow');
    }
  });
});

describe('gates', () => {
  const gates: Gate[] = [
    { kind: 'plan_approval' },
    { kind: 'task_failed', taskId: 't1', attempts: 3, explanation: 'x' },
    { kind: 'budget', explanation: 'x' },
    { kind: 'need_test_command' },
    { kind: 'accept_result', summary: 's', passed: true },
  ];

  it('maps the plan gate to its own status and every other gate to awaiting_decision', () => {
    expect(statusForGate(gates[0] as Gate)).toBe('awaiting_plan_approval');
    for (const gate of gates.slice(1))
      expect(statusForGate(gate)).toBe('awaiting_decision');
  });

  it('waits at a gate and keeps it on the run', () => {
    const waiting = waitAtGate(run('planning'), { kind: 'plan_approval' });
    expect(waiting).toMatchObject({
      status: 'awaiting_plan_approval',
      gate: { kind: 'plan_approval' },
    });
  });

  it('waits for a decision from running and verifying, not from planning', () => {
    const gate: Gate = { kind: 'budget', explanation: 'x' };
    expect(waitAtGate(run('running'), gate).status).toBe('awaiting_decision');
    expect(waitAtGate(run('verifying'), gate).status).toBe('awaiting_decision');
    expect(() => waitAtGate(run('planning'), gate)).toThrow(PipelineStateError);
    expect(() => waitAtGate(run('completed'), gate)).toThrow(PipelineStateError);
  });

  it('clears the gate when the person decides and the run moves on', () => {
    const waiting = waitAtGate(run('running'), {
      kind: 'accept_result',
      summary: 's',
      passed: true,
    });
    const next = moveRun(waiting, 'completed', 7);
    expect(next.gate).toBeUndefined();
    expect('gate' in next).toBe(false);
  });

  it('refuses to enter a waiting status without a gate', () => {
    expect(() => moveRun(run('running'), 'awaiting_decision', 1)).toThrow(
      PipelineStateError,
    );
    expect(() => moveRun(run('planning'), 'awaiting_plan_approval', 1)).toThrow(
      PipelineStateError,
    );
  });
});

describe('task moves', () => {
  it('lists every status from docs/PIPELINE.md and nothing else', () => {
    expect(TASK_STATUSES.sort()).toEqual(
      [
        'pending',
        'architecting',
        'testing',
        'developing',
        'verifying',
        'reviewing',
        'passed',
        'failed',
        'skipped',
      ].sort(),
    );
  });

  it.each(
    TASK_STATUSES.flatMap((from) => TASK_STATUSES.map((to) => [from, to] as const)),
  )('from %s to %s follows the table', (from, to) => {
    const allowed = TASK_MOVES[from].includes(to);
    expect(canMoveTask(from, to)).toBe(allowed);
    if (allowed) expect(moveTask(task(from), to).status).toBe(to);
    else expect(() => moveTask(task(from), to)).toThrow(PipelineStateError);
  });

  it('follows the happy path in order', () => {
    let t = task('pending');
    for (const next of [
      'architecting',
      'testing',
      'developing',
      'verifying',
      'reviewing',
      'passed',
    ] as const) {
      t = moveTask(t, next);
    }
    expect(t).toMatchObject({ status: 'passed', attempts: 1 });
  });

  it('counts a Developer attempt each time the task goes (back) to developing', () => {
    let t = moveTask(task('testing'), 'developing');
    t = moveTask(t, 'verifying');
    t = moveTask(t, 'developing'); // verify failed
    t = moveTask(t, 'verifying');
    t = moveTask(t, 'reviewing');
    t = moveTask(t, 'developing'); // reviewer asked for changes
    expect(t.attempts).toBe(3);
  });

  it('lets a person retry a failed task from the start or from the code', () => {
    expect(moveTask(task('failed', 3), 'pending').attempts).toBe(3);
    expect(moveTask(task('failed', 3), 'developing').attempts).toBe(4);
  });

  it('never leaves passed or skipped', () => {
    expect(TASK_MOVES.passed).toEqual([]);
    expect(TASK_MOVES.skipped).toEqual([]);
  });
});
