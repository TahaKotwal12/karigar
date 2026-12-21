import { describe, expect, it } from 'vitest';
import { AuthError } from '../../../src/core/errors';
import { editTask } from '../../../src/core/pipeline/planEdit';
import { planProblem } from '../../../src/core/pipeline/orchestrator';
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
/** One task that passes at the first try. */
const goodTask = () => flat(architect(), tester(), developer(), reviewer(APPROVE));
const kinds = (events: { type: string }[], type: string) =>
  events.filter((e) => e.type === type);

describe('startRun: a full run', () => {
  it('plans, waits for approval, builds the task, checks everything and waits for acceptance', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), goodTask()),
      // baseline, task verify, final verify
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
    });
    expect(s.run.status).toBe('completed');
    expect(s.run.plan?.tasks.map((t) => t.status)).toEqual(['passed']);
    expect(s.gates.kinds).toEqual(['plan_approval', 'accept_result']);
    expect(s.run.finishedAt).toBeDefined();
    expect(s.run.gate).toBeUndefined();
    expect(s.run.testCommand).toBe('npm test');
  });

  it('saves the run after every step: what is on disk is what was returned', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
    });
    expect(s.saved).toEqual(s.run);
  });

  it('takes checkpoints at the start and at the end, plus one before each developer attempt', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
    });
    expect(s.checkpoints).toEqual([
      'start of run',
      'before developer attempt 1',
      'end of run',
    ]);
    expect(s.run.checkpoints).toEqual(['cp1', 'cp2', 'cp3']);
  });

  it('runs the final check of the whole project and tells the person at gate 2', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
    });
    const gate = s.gates.asked[1]?.gate as { summary: string; passed: boolean | null };
    expect(gate.passed).toBe(true);
    expect(gate.summary).toContain('1 of 1 tasks passed');
    expect(s.terminal.requests).toHaveLength(3);
    expect(kinds(s.events, 'verify_started')).toHaveLength(3);
  });

  it('runs tasks in order and writes every step to events.jsonl', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['One', 'Two']), goodTask(), goodTask()),
      commands: [FAIL1, PASS1, FAIL1, PASS1, PASS1],
      gates: [approve, accept],
    });
    expect(s.run.plan?.tasks.map((t) => t.status)).toEqual(['passed', 'passed']);
    const types = s.logged.map((e) => e.type);
    expect(types[0]).toBe('run_started');
    expect(types.at(-1)).toBe('run_finished');
    expect(types.filter((t) => t === 'gate_waiting')).toHaveLength(2);
    expect(s.logged.filter((e) => e.type === 'role_started')).toHaveLength(8);
    expect(s.logged.at(-1)).toEqual({ type: 'run_finished', status: 'completed' });
  });

  it('tells the screen about the gates with plain words and a kind', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
    });
    const waiting = s.events.filter((e) => e.type === 'gate_waiting');
    expect(waiting.map((e) => e.type === 'gate_waiting' && e.kind)).toEqual([
      'plan_approval',
      'accept_result',
    ]);
  });
});

describe('startRun: Gate 1, the plan', () => {
  it('builds what the person approved after editing the plan', async () => {
    const s = await runScenario({
      // two tasks were planned; the person deletes the second one
      turns: flat(planTurn(['One', 'Two']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [
        ({ run }) => ({
          action: 'approve',
          plan: { ...run.plan, tasks: run.plan?.tasks.slice(0, 1) },
        }),
        accept,
      ],
    });
    expect(s.run.status).toBe('completed');
    expect(s.run.plan?.tasks.map((x) => x.title)).toEqual(['One']);
  });

  it('builds a task the edited plan wrongly marked as passed', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['One']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [
        ({ run }) => ({
          action: 'approve',
          plan: {
            ...run.plan,
            tasks: (run.plan?.tasks ?? []).map((t) => ({
              ...t,
              status: 'passed' as const,
              attempts: 5,
            })),
          },
        }),
        accept,
      ],
    });
    expect(s.terminal.requests.length).toBeGreaterThan(0);
    expect(s.run.plan?.tasks[0]?.attempts).toBeLessThan(5);
  });

  it('stops without building anything when the plan is cancelled', async () => {
    const s = await runScenario({
      turns: planTurn(['Add sum']),
      commands: [],
      gates: [{ action: 'cancel' }],
    });
    expect(s.run.status).toBe('stopped');
    expect(s.terminal.requests).toEqual([]);
    expect(s.checkpoints).toEqual([]);
  });

  it('asks again when the edited plan breaks the rules', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [
        {
          action: 'approve',
          plan: { tasks: [], testCommand: null, language: '', risks: [] },
        },
        approve,
        accept,
      ],
    });
    expect(s.run.status).toBe('completed');
    expect(s.gates.kinds).toEqual(['plan_approval', 'plan_approval', 'accept_result']);
    expect(s.run.warnings.map((w) => w.message)).toContain('A plan needs 1 to 8 tasks.');
  });

  it('fails the run when the planner cannot make a plan', async () => {
    const bad = [
      {
        type: 'tool_call' as const,
        id: 'p1',
        name: 'attempt_completion',
        input: { summary: 'not json' },
      },
    ];
    const s = await runScenario({ turns: [bad, bad], commands: [], gates: [] });
    expect(s.run.status).toBe('failed');
    expect(s.run.warnings.map((w) => w.message).join(' ')).toContain('plan');
    expect(s.gates.asked).toEqual([]);
  });

  it('gives the reason as its own sentence when something stops the run', async () => {
    const s = await runScenario({
      turns: [planTurn(['Add sum'])].flat(1),
      commands: [],
      gates: [],
      deps: {
        gates: {
          ask: async () => {
            throw new AuthError();
          },
        },
      },
    });

    expect(s.run.warnings.map((w) => w.message)).toContain(
      `The run stopped. ${new AuthError().userMessage}`,
    );
  });
});

describe('planProblem', () => {
  const task = (id: string, doneWhen: string[] = ['x']) => ({
    id,
    title: id,
    description: '',
    doneWhen,
    filesHint: [],
    status: 'pending' as const,
    attempts: 0,
  });
  const plan = (tasks: ReturnType<typeof task>[]) => ({
    testCommand: null,
    language: '',
    risks: [],
    tasks,
  });

  it('accepts a good plan', () => {
    expect(planProblem(plan([task('a'), task('b')]))).toBeUndefined();
  });

  it.each([
    ['no tasks', plan([]), 'needs 1 to 8'],
    [
      'too many',
      plan(Array.from({ length: 9 }, (_, i) => task(`t${i}`))),
      'needs 1 to 8',
    ],
    ['no checks', plan([task('a', [])]), 'at least one check'],
    ['repeated ids', plan([task('a'), task('a')]), 'same id'],
  ])('refuses %s', (_name, p, text) => {
    expect(planProblem(p)).toContain(text);
  });

  it('works with the plan edit helpers', () => {
    const p = plan([task('a')]);
    const edited = editTask(p, 'a', { title: 'New' });
    expect(edited.ok && planProblem(edited.plan)).toBeUndefined();
  });
});
