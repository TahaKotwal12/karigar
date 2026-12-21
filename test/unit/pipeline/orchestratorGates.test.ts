import { describe, expect, it } from 'vitest';
import { done } from '../agent/loopSetup';
import {
  FAIL1,
  PASS1,
  architect,
  developer,
  flat,
  planTurn,
  reviewer,
  runScenario,
  tester,
} from './runHarness';

const approve = { action: 'approve' };
const accept = { action: 'accept' };
const APPROVE = 'VERDICT: APPROVE';
const goodTask = () => flat(architect(), tester(), developer(), reviewer(APPROVE));
/** A task whose only attempt fails its tests. */
const failingTask = () => flat(architect(), tester(), developer());
const one = { deps: { maxRetries: 1 } };

describe('gate: a task did not pass', () => {
  it('still tries once when retries are set to 0', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), failingTask()),
      commands: [FAIL1, FAIL1],
      gates: [{ action: 'approve' }, { action: 'stop' }],
      deps: { maxRetries: 0 },
    });

    expect(s.gates.kinds).toEqual(['plan_approval', 'task_failed']);
    expect(s.saved.plan?.tasks[0]?.attempts).toBe(1);
  });

  it('asks the person, and runs the task again on retry', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), failingTask(), goodTask()),
      commands: [FAIL1, FAIL1, FAIL1, PASS1, PASS1],
      gates: [approve, { action: 'retry' }, accept],
      ...one,
    });
    expect(s.run.status).toBe('completed');
    expect(s.gates.kinds).toEqual(['plan_approval', 'task_failed', 'accept_result']);
    const gate = s.gates.asked[1]?.gate as {
      taskId: string;
      attempts: number;
      explanation: string;
    };
    expect(gate.attempts).toBe(1);
    expect(gate.explanation).toContain('limit of 1');
    expect(s.run.plan?.tasks[0]).toMatchObject({ status: 'passed', attempts: 2 });
  });

  it('gives a retried task a new allowance, so it fails again after that', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), failingTask(), failingTask()),
      commands: [FAIL1, FAIL1, FAIL1, FAIL1],
      gates: [approve, { action: 'retry' }, { action: 'stop' }],
      ...one,
    });
    expect(s.gates.kinds).toEqual(['plan_approval', 'task_failed', 'task_failed']);
    expect(s.run.status).toBe('stopped');
    expect((s.gates.asked[2]?.gate as { attempts: number }).attempts).toBe(2);
  });

  it('skips the task and goes on to the next one, and says so at the end', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['One', 'Two']), failingTask(), goodTask()),
      commands: [FAIL1, FAIL1, FAIL1, PASS1, PASS1],
      gates: [approve, { action: 'skip' }, accept],
      ...one,
    });
    expect(s.run.plan?.tasks.map((t) => t.status)).toEqual(['skipped', 'passed']);
    const gate = s.gates.asked.at(-1)?.gate as { summary: string };
    expect(gate.summary).toContain('1 of 2 tasks passed, 1 skipped');
    expect(s.run.status).toBe('completed');
  });

  it('lets the person change the task and then runs it again', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), failingTask(), goodTask()),
      commands: [FAIL1, FAIL1, FAIL1, PASS1, PASS1],
      gates: [
        approve,
        { action: 'edit', changes: { title: 'Add sum, simpler' } },
        accept,
      ],
      ...one,
    });
    expect(s.run.plan?.tasks[0]).toMatchObject({
      title: 'Add sum, simpler',
      status: 'passed',
    });
  });

  it('asks again when the change is not allowed', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), failingTask()),
      commands: [FAIL1, FAIL1],
      gates: [approve, { action: 'edit', changes: { doneWhen: [] } }, { action: 'stop' }],
      ...one,
    });
    expect(s.gates.kinds).toEqual(['plan_approval', 'task_failed', 'task_failed']);
    expect(s.run.status).toBe('stopped');
  });

  it('stops the run when the person says stop, keeping everything done so far', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['One', 'Two']), goodTask(), failingTask()),
      commands: [FAIL1, PASS1, FAIL1, FAIL1],
      gates: [approve, { action: 'stop' }],
      ...one,
    });
    expect(s.run.status).toBe('stopped');
    expect(s.run.plan?.tasks.map((t) => t.status)).toEqual(['passed', 'failed']);
    expect(s.logged.at(-1)).toEqual({ type: 'run_finished', status: 'stopped' });
    expect(s.saved).toEqual(s.run);
  });

  it('shows a task that stopped for another reason with the reason in plain words', async () => {
    const forgot = done('All written.');
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), architect(), [forgot, forgot]),
      commands: [],
      gates: [approve, { action: 'stop' }],
    });
    const gate = s.gates.asked[1]?.gate as { explanation: string };
    expect(s.gates.kinds[1]).toBe('task_failed');
    expect(gate.explanation).toContain('without writing tests');
  });
});

describe('gate: the budget', () => {
  const budget = { maxTokens: 100, maxCostUsd: 0 };

  it('stops before a task starts when the limit is already reached', async () => {
    const s = await runScenario({
      turns: planTurn(['Add sum']),
      commands: [],
      gates: [approve, { action: 'stop' }],
      deps: { budget, spent: () => ({ tokens: 500, costUsd: 0 }) },
    });
    expect(s.gates.kinds).toEqual(['plan_approval', 'budget']);
    expect(s.run.status).toBe('stopped');
    expect(s.terminal.requests).toEqual([]);
    expect((s.gates.asked[1]?.gate as { explanation: string }).explanation).toContain(
      'token limit',
    );
  });

  it('names the money limit', async () => {
    const s = await runScenario({
      turns: planTurn(['Add sum']),
      commands: [],
      gates: [approve, { action: 'stop' }],
      deps: {
        budget: { maxTokens: 0, maxCostUsd: 2 },
        spent: () => ({ tokens: 0, costUsd: 2.5 }),
      },
    });
    expect((s.gates.asked[1]?.gate as { explanation: string }).explanation).toContain(
      'money limit',
    );
  });

  it('lifts the limit for the rest of the run when the person carries on', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, { action: 'continue' }, accept],
      deps: { budget, spent: () => ({ tokens: 500, costUsd: 0 }) },
    });
    expect(s.run.status).toBe('completed');
    expect(s.run.warnings.some((w) => w.kind === 'budget')).toBe(true);
  });

  it('stops a task between attempts when the limit is reached part way', async () => {
    let calls = 0;
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), architect(), tester()),
      commands: [FAIL1],
      gates: [approve, { action: 'stop' }],
      deps: {
        budget,
        // fine before the task starts, over by the time the Developer would start
        spent: () => ({ tokens: ++calls === 1 ? 0 : 500, costUsd: 0 }),
      },
    });
    expect(s.gates.kinds).toEqual(['plan_approval', 'budget']);
    expect(s.run.plan?.tasks[0]?.status).toBe('failed');
    expect(s.run.status).toBe('stopped');
  });

  it('never asks when no limit is set', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
      deps: {
        budget: { maxTokens: 0, maxCostUsd: 0 },
        spent: () => ({ tokens: 1e9, costUsd: 1e9 }),
      },
    });
    expect(s.gates.kinds).toEqual(['plan_approval', 'accept_result']);
  });
});

describe('gate: the final result', () => {
  it('still shows a failing final check to the person and lets them decide', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, FAIL1],
      gates: [approve, accept],
    });
    const gate = s.gates.asked[1]?.gate as { passed: boolean | null; summary: string };
    expect(gate.passed).toBe(false);
    expect(gate.summary).toContain('fail');
    expect(s.run.status).toBe('completed');
  });

  it('goes back to the first checkpoint when the person asks to restore', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, { action: 'restore' }],
    });
    expect(s.restored).toEqual(['cp1']);
    expect(s.run.status).toBe('stopped');
  });

  it('does not go back to a later checkpoint when the start snapshot failed', async () => {
    let calls = 0;
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, { action: 'restore' }],
      deps: {
        checkpoints: {
          async snapshot() {
            calls += 1;
            return calls === 1 ? { warning: 'no snapshot' } : { id: 'later' };
          },
        },
      },
    });
    expect(s.restored).toEqual([]);
    expect(s.run.warnings.map((w) => w.message).join(' ')).toContain(
      'no start-of-run checkpoint',
    );
  });

  it('says so when there is nothing to go back to', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, { action: 'restore' }],
      deps: { checkpoints: undefined },
    });
    expect(s.restored).toEqual([]);
    expect(s.run.warnings.map((w) => w.message).join(' ')).toContain(
      'no start-of-run checkpoint',
    );
  });
});

describe('gate: no test command', () => {
  const noCommand = { command: undefined };

  it('uses the command the planner suggested when nothing else is found', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['Add sum'], 'make check'), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
      ...noCommand,
    });
    expect(s.run.testCommand).toBe('make check');
    expect(s.terminal.requests[0]?.command).toBe('make check');
  });

  it('ignores a detected command that is not one line and asks instead', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['Add sum'], null), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, { action: 'stop' }],
      command: 'make a\nmake b',
    });
    expect(s.gates.kinds).toEqual(['plan_approval', 'need_test_command']);
    expect(s.run.testCommand).toBeUndefined();
  });

  it('asks for a command when there is none, then goes on with the typed one', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['Add sum'], null), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, { action: 'command', command: ' npm run check ' }, accept],
      ...noCommand,
    });
    expect(s.gates.kinds).toEqual([
      'plan_approval',
      'need_test_command',
      'accept_result',
    ]);
    expect(s.run.testCommand).toBe('npm run check');
    expect(s.terminal.requests[0]?.command).toBe('npm run check');
  });

  it('asks again for a command that is not one short line', async () => {
    const s = await runScenario({
      turns: planTurn(['Add sum'], null),
      commands: [],
      gates: [approve, { action: 'command', command: 'a\nb' }, { action: 'stop' }],
      ...noCommand,
    });
    expect(s.gates.kinds).toEqual([
      'plan_approval',
      'need_test_command',
      'need_test_command',
    ]);
    expect(s.run.status).toBe('stopped');
  });

  it('goes on UNVERIFIED only when the person chooses it, and says so everywhere', async () => {
    const s = await runScenario({
      turns: flat(
        planTurn(['Add sum'], null),
        architect(),
        developer(),
        reviewer(APPROVE),
      ),
      commands: [],
      gates: [approve, { action: 'unverified' }, accept],
      ...noCommand,
    });
    expect(s.run.unverified).toBe(true);
    expect(s.run.status).toBe('completed');
    expect(s.run.warnings.some((w) => w.kind === 'unverified')).toBe(true);
    expect(s.terminal.requests).toEqual([]);
    const gate = s.gates.asked.at(-1)?.gate as {
      passed: boolean | null;
      summary: string;
    };
    expect(gate.passed).toBeNull();
    expect(gate.summary).toContain('UNVERIFIED');
  });

  it('never skips the tests silently', async () => {
    const s = await runScenario({
      turns: planTurn(['Add sum'], null),
      commands: [],
      gates: [approve, { action: 'stop' }],
      ...noCommand,
    });
    expect(s.gates.kinds).toEqual(['plan_approval', 'need_test_command']);
    expect(s.run.unverified).toBeUndefined();
  });
});

describe('stopping', () => {
  it('stops when the person stops while a gate is open', async () => {
    const s = await runScenario({
      turns: planTurn(['Add sum']),
      commands: [],
      gates: ['abort'],
    });
    expect(s.run.status).toBe('stopped');
    expect(s.saved.status).toBe('stopped');
    expect(s.logged.at(-1)).toEqual({ type: 'run_finished', status: 'stopped' });
  });

  it('stops before doing anything when it is already stopped', async () => {
    const stop = new AbortController();
    stop.abort();
    const s = await runScenario({
      turns: [],
      commands: [],
      gates: [],
      signal: stop.signal,
    });
    expect(s.run.status).toBe('stopped');
    expect(s.provider.requests).toEqual([]);
  });
});

describe('what the Reviewer sees', () => {
  it('asks for the change since the start checkpoint of the run', async () => {
    const asked: (string | undefined)[] = [];
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
      deps: {
        diffOf: async (since) => {
          asked.push(since);
          return '+ new line';
        },
      },
    });
    expect(s.run.status).toBe('completed');
    // The Reviewer asks, and so does the proof report: always from the same start.
    expect(asked).toHaveLength(2);
    expect(new Set(asked)).toEqual(new Set([s.run.startCheckpoint]));
    expect(s.run.startCheckpoint).toBe('cp1');
  });

  it('says the change is not available when the host cannot tell', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
      deps: { diffOf: async () => undefined },
    });
    expect(s.run.status).toBe('completed');
  });
});
