import { describe, expect, it } from 'vitest';
import type { FakeStep } from '../../../src/core/providers/fake';
import {
  FAIL1,
  PASS1,
  architect,
  developer,
  flat,
  of,
  passedOutcome,
  reviewer,
  scenario,
  statuses,
  task,
  tester,
} from './taskHarness';

describe('runTask: the happy path', () => {
  it('passes at the first try, walking the statuses in order', async () => {
    const s = await scenario({
      turns: [
        architect(),
        ...tester(),
        ...developer(),
        reviewer('VERDICT: APPROVE'),
      ].flatMap((t) => (Array.isArray(t[0]) ? (t as FakeStep[][]) : [t as FakeStep[]])),
      commands: [FAIL1, PASS1],
    });
    const o = passedOutcome(s.outcome);
    expect(o.unverified).toBe(false);
    expect(o.task).toMatchObject({ status: 'passed', attempts: 1 });
    expect(statuses(s.saved)).toEqual([
      'architecting',
      'testing',
      'developing',
      'verifying',
      'reviewing',
      'passed',
    ]);
    expect(o.verification).toMatchObject({ status: 'passed', command: 'npm test' });
  });

  it('runs the roles in order and tells the events', async () => {
    const s = await scenario({
      turns: flat(architect(), tester(), developer(), reviewer('VERDICT: APPROVE')),
      commands: [FAIL1, PASS1],
    });
    const roles = of(s.events, 'role_started').map((e) => e.role);
    expect(roles).toEqual(['architect', 'tester', 'developer', 'reviewer']);
    expect(of(s.events, 'role_finished')).toHaveLength(4);
    expect(of(s.events, 'verify_started').map((e) => e.command)).toEqual([
      'npm test',
      'npm test',
    ]);
    expect(of(s.events, 'verify_result').map((e) => e.passed)).toEqual([false, true]);
    expect(of(s.events, 'retry')).toEqual([]);
  });

  it('runs the baseline before the developer and the real test after', async () => {
    const s = await scenario({
      turns: flat(architect(), tester(), developer(), reviewer('VERDICT: APPROVE')),
      commands: [FAIL1, PASS1],
    });
    expect(s.fake.requests).toHaveLength(2);
    const order = s.events
      .filter((e) => e.type === 'role_started' || e.type === 'verify_started')
      .map((e) => (e.type === 'role_started' ? e.role : 'verify'));
    expect(order).toEqual([
      'architect',
      'tester',
      'verify',
      'developer',
      'verify',
      'reviewer',
    ]);
  });

  it('gives the first developer attempt no feedback and a failing baseline raises no warning', async () => {
    const s = await scenario({
      turns: flat(architect(), tester(), developer(), reviewer('VERDICT: APPROVE')),
      commands: [FAIL1, PASS1],
    });
    expect(s.promptOf('DEVELOPER')).toContain('(none)');
    expect(passedOutcome(s.outcome).warnings).toEqual([]);
  });

  it('warns when the new tests already pass before any code', async () => {
    const s = await scenario({
      turns: flat(architect(), tester(), developer(), reviewer('VERDICT: APPROVE')),
      commands: [PASS1, PASS1],
    });
    const warnings = passedOutcome(s.outcome).warnings.map((w) => w.message);
    expect(warnings.join(' ')).toContain('already pass');
  });

  it('warns when the baseline crashes instead of failing a test', async () => {
    const s = await scenario({
      turns: flat(architect(), tester(), developer(), reviewer('VERDICT: APPROVE')),
      commands: [{ output: 'SyntaxError', exitCode: 1 }, PASS1],
    });
    expect(
      passedOutcome(s.outcome)
        .warnings.map((w) => w.message)
        .join(' '),
    ).toContain('Baseline');
  });
});

describe('runTask: retries', () => {
  it('feeds the test output to the developer and passes on the second attempt', async () => {
    const s = await scenario({
      turns: flat(
        architect(),
        tester(),
        developer(),
        developer(),
        reviewer('VERDICT: APPROVE'),
      ),
      commands: [
        FAIL1,
        { output: 'Tests  1 failed (1)\nexpected 3 got 4', exitCode: 1 },
        PASS1,
      ],
    });
    const o = passedOutcome(s.outcome);
    expect(o.task.attempts).toBe(2);
    expect(of(s.events, 'retry')).toEqual([
      {
        type: 'retry',
        taskId: 't1',
        attempt: 2,
        reason: expect.stringContaining('fail'),
      },
    ]);
    const second = s.promptOf('DEVELOPER', 1);
    expect(second).toContain('expected 3 got 4');
    expect(second).toContain('attempt 1 of 3');
    expect(statuses(s.saved)).toEqual([
      'architecting',
      'testing',
      'developing',
      'verifying',
      'developing',
      'verifying',
      'reviewing',
      'passed',
    ]);
  });

  it('sends the reviewer notes back when the reviewer rejects, then passes', async () => {
    const s = await scenario({
      turns: flat(
        architect(),
        tester(),
        developer(),
        reviewer(
          'VERDICT: CHANGES_NEEDED\n1. HIGH: src/sum.ts:1 ignores negative numbers.',
        ),
        developer(),
        reviewer('VERDICT: APPROVE'),
      ),
      commands: [FAIL1, PASS1, PASS1],
    });
    const o = passedOutcome(s.outcome);
    expect(o.task.attempts).toBe(2);
    expect(s.promptOf('DEVELOPER', 1)).toContain(
      'HIGH: src/sum.ts:1 ignores negative numbers.',
    );
    expect(statuses(s.saved).filter((x) => x === 'reviewing')).toHaveLength(2);
  });

  it('stops after the attempt limit and says why, leaving the gate to the caller', async () => {
    const s = await scenario({
      turns: flat(architect(), tester(), developer(), developer()),
      commands: [FAIL1, FAIL1, FAIL1],
      deps: { maxAttempts: 2 },
    });
    expect(s.outcome).toMatchObject({
      status: 'failed',
      reason: 'retries_exhausted',
      task: { status: 'failed', attempts: 2 },
    });
    if (s.outcome.status === 'failed') {
      expect(s.outcome.message).toContain('limit of 2');
      expect(s.outcome.verification?.status).toBe('failed');
    }
    expect(of(s.events, 'role_started').filter((e) => e.role === 'reviewer')).toEqual([]);
  });

  it('counts a rejected review towards the limit', async () => {
    const s = await scenario({
      turns: flat(
        architect(),
        tester(),
        developer(),
        reviewer('VERDICT: CHANGES_NEEDED\n1. LOW: x'),
      ),
      commands: [FAIL1, PASS1],
      deps: { maxAttempts: 1 },
    });
    expect(s.outcome).toMatchObject({ status: 'failed', reason: 'retries_exhausted' });
    if (s.outcome.status === 'failed')
      expect(s.outcome.reviewerNotes).toContain('LOW: x');
  });

  it('counts attempts already made: a failed task sent round again gets only what is left', async () => {
    const s = await scenario({
      turns: flat(architect(), tester(), developer(), developer()),
      commands: [FAIL1, FAIL1, FAIL1],
      task: { ...task, status: 'failed', attempts: 3 },
      deps: { maxAttempts: 5 },
    });
    expect(s.outcome).toMatchObject({
      status: 'failed',
      reason: 'retries_exhausted',
      task: { attempts: 5 },
    });
    expect(s.promptOf('DEVELOPER')).toContain('ATTEMPT 4 OF 5');
  });

  it('does not start a round when the allowance is already used up', async () => {
    const s = await scenario({
      turns: [],
      commands: [],
      task: { ...task, status: 'failed', attempts: 3 },
      deps: { maxAttempts: 3 },
    });
    expect(s.outcome).toMatchObject({ status: 'failed', reason: 'retries_exhausted' });
    expect(s.provider.requests).toEqual([]);
  });

  it('restarts a failed task from the beginning', async () => {
    const s = await scenario({
      turns: flat(architect(), tester(), developer(), reviewer('VERDICT: APPROVE')),
      commands: [FAIL1, PASS1],
      task: { ...task, status: 'failed', attempts: 1 },
      deps: { maxAttempts: 3 },
    });
    expect(statuses(s.saved)[0]).toBe('pending');
    expect(passedOutcome(s.outcome).task.attempts).toBe(2);
  });

  it('refuses a task that is already running or finished', async () => {
    const s = await scenario({
      turns: [],
      commands: [],
      task: { ...task, status: 'reviewing' },
    });
    expect(s.outcome).toMatchObject({ status: 'failed', reason: 'role_failed' });
    expect(s.provider.requests).toEqual([]);
  });

  it('shows the same warning only once across attempts', async () => {
    const s = await scenario({
      turns: flat(
        architect(),
        tester(),
        developer(),
        developer(),
        developer(),
        reviewer('VERDICT: APPROVE'),
      ),
      commands: [PASS1, FAIL1, FAIL1, PASS1],
    });
    const warnings = passedOutcome(s.outcome).warnings;
    const messages = warnings.map((w) => w.message);
    expect(new Set(messages).size).toBe(messages.length);
    expect(of(s.events, 'warning').map((e) => e.message)).toEqual(messages);
  });

  it('treats an unclear reviewer answer as a request for changes, with a warning', async () => {
    const s = await scenario({
      turns: flat(
        architect(),
        tester(),
        developer(),
        reviewer('Looks ok'),
        reviewer('still unsure'),
      ),
      commands: [FAIL1, PASS1],
      deps: { maxAttempts: 1 },
    });
    expect(s.outcome.status).toBe('failed');
    expect(s.outcome.warnings.map((w) => w.message).join(' ')).toContain('clear verdict');
  });

  it('reminds the reviewer once and accepts the corrected answer', async () => {
    const s = await scenario({
      turns: flat(
        architect(),
        tester(),
        developer(),
        reviewer('Looks ok'),
        reviewer('VERDICT: APPROVE'),
      ),
      commands: [FAIL1, PASS1],
    });
    passedOutcome(s.outcome);
  });
});

describe('runTask: checkpoints', () => {
  it('takes one before each developer attempt and reports them', async () => {
    const labels: string[] = [];
    let n = 0;
    const s = await scenario({
      turns: flat(
        architect(),
        tester(),
        developer(),
        developer(),
        reviewer('VERDICT: APPROVE'),
      ),
      commands: [FAIL1, FAIL1, PASS1],
      deps: {
        checkpoints: {
          async snapshot(label) {
            labels.push(label);
            return { id: `cp${++n}` };
          },
        },
      },
    });
    const o = passedOutcome(s.outcome);
    expect(labels).toEqual(['before developer attempt 1', 'before developer attempt 2']);
    expect(o.checkpoints).toEqual(['cp1', 'cp2']);
    expect(of(s.events, 'checkpoint_created').map((e) => e.checkpointId)).toEqual([
      'cp1',
      'cp2',
    ]);
  });

  it('shows a checkpoint problem as a warning and carries on', async () => {
    const s = await scenario({
      turns: flat(architect(), tester(), developer(), reviewer('VERDICT: APPROVE')),
      commands: [FAIL1, PASS1],
      deps: {
        checkpoints: { snapshot: async () => ({ warning: 'No snapshot taken.' }) },
      },
    });
    const o = passedOutcome(s.outcome);
    expect(o.checkpoints).toEqual([]);
    expect(o.warnings.map((w) => w.message)).toContain('No snapshot taken.');
  });
});
