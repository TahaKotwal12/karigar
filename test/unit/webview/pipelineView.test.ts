import { describe, expect, it } from 'vitest';
import type { PipelineToWebview, RunView } from '../../../webview/src/pipelineProtocol';
import {
  elapsedMs,
  emptyPipeline,
  laneMs,
  markStarting,
  reducePipeline,
  type PipelineView,
} from '../../../webview/src/state/pipelineView';

// ---- scripted streams -------------------------------------------------------------

const task = (id: string, status = 'pending', attempts = 0) => ({
  id,
  title: `Task ${id}`,
  description: '',
  doneWhen: ['it works'],
  filesHint: [],
  status,
  attempts,
});

const runOf = (over: Partial<RunView> = {}): RunView => ({
  id: 'r1',
  requirement: 'add a sum function',
  status: 'running',
  plan: { testCommand: 'npm test', language: 'TS', tasks: [task('t1')], risks: [] },
  warnings: [],
  checkpoints: [],
  startedAt: 1_000,
  ...over,
});

const withTasks = (...tasks: ReturnType<typeof task>[]) => ({
  testCommand: 'npm test',
  language: 'TS',
  tasks,
  risks: [],
});

const saved = (run: RunView, active = true): PipelineToWebview => ({
  type: 'pipeline_run',
  run,
  active,
});
const ev = (event: Record<string, unknown>, runId = 'r1'): PipelineToWebview => ({
  type: 'pipeline_event',
  runId,
  event: event as { type: string },
});

type Step = PipelineToWebview | [number, PipelineToWebview];

/** Plays the steps in order; a step may carry the time it arrived at. */
function play(steps: Step[], from: PipelineView = emptyPipeline()): PipelineView {
  let now = 1_000;
  return steps.reduce<PipelineView>((view, step) => {
    const [at, message] = Array.isArray(step) ? step : [now, step];
    now = at;
    return reducePipeline(view, message, at);
  }, from);
}

const start = (role: string, at: number, taskId = 't1'): Step => [
  at,
  ev({ type: 'role_started', role, taskId }),
];
const end = (role: string, at: number, taskId = 't1'): Step => [
  at,
  ev({ type: 'role_finished', role, taskId }),
];
const usage = (inTokens: number, out: number, spent?: number): Step =>
  ev({
    type: 'usage',
    usage: { in: inTokens, out },
    ...(spent !== undefined && { meter: { spentUsd: spent, total: { costUsd: spent } } }),
  });
const verifyStart = (at: number): Step => [
  at,
  ev({ type: 'verify_started', command: 'npm test' }),
];
const verifyEnd = (at: number, passed: boolean): Step => [
  at,
  ev({
    type: 'verify_result',
    command: 'npm test',
    passed,
    exitCode: passed ? 0 : 1,
    outputTail: passed ? '1 passed' : '1 failed',
  }),
];

const lane = (view: PipelineView, name: string, taskId = 't1') => {
  const found = view.tasks.find((t) => t.id === taskId);
  const l = found?.lanes[name as keyof typeof found.lanes];
  if (!l) throw new Error(`no lane ${name}`);
  return l;
};

// ---- the states ---------------------------------------------------------------------

describe('pipeline view: empty, loading and the phases of a run', () => {
  it('is empty before any run, loading after Start, and a notice ends the loading', () => {
    const empty = emptyPipeline();
    expect(empty.phase).toBe('empty');
    const loading = markStarting(empty);
    expect(loading.phase).toBe('loading');
    const refused = reducePipeline(
      loading,
      {
        type: 'pipeline_notice',
        level: 'error',
        text: 'No AI model is set up yet.',
        fix: 'Set a key',
      },
      5,
    );
    expect(refused.phase).toBe('empty');
    expect(refused.notice).toEqual({
      level: 'error',
      text: 'No AI model is set up yet.',
      fix: 'Set a key',
    });
  });

  it.each([
    ['planning', true, 'planning'],
    ['planning', false, 'interrupted'],
    ['running', true, 'running'],
    ['running', false, 'interrupted'],
    ['verifying', true, 'running'],
    ['completed', false, 'completed'],
    ['stopped', false, 'stopped'],
    ['failed', false, 'failed'],
  ] as const)('shows %s (working: %s) as %s', (status, active, phase) => {
    const finished = ['completed', 'stopped', 'failed'].includes(status);
    const view = play([
      saved(runOf({ status, ...(finished && { finishedAt: 2_000 }) }), active),
    ]);
    expect(view.phase).toBe(phase);
  });

  it('is paused at a gate while it is being worked on, and interrupted after a reload', () => {
    const gated = runOf({
      status: 'awaiting_plan_approval',
      gate: { kind: 'plan_approval' },
    });
    expect(play([saved(gated, true)]).phase).toBe('paused');
    expect(play([saved(gated, false)]).phase).toBe('interrupted');
  });

  it('forgets the last run when a different run comes in', () => {
    const view = play([
      saved(runOf()),
      ev({ type: 'warning', message: 'old warning' }),
      saved(runOf({ id: 'r2', plan: withTasks(task('x')) })),
    ]);
    expect(view.runId).toBe('r2');
    expect(view.tasks.map((t) => t.id)).toEqual(['x']);
    expect(view.warnings).toEqual([]);
  });
});

// ---- the planner and the plan gate ----------------------------------------------------

describe('pipeline view: planning and the plan gate', () => {
  it('puts the planner’s words and tokens in the planner lane', () => {
    const view = play([
      saved(runOf({ status: 'planning', plan: undefined })),
      ev({ type: 'message_start', messageId: 'm1', role: 'assistant' }),
      ev({ type: 'text_delta', messageId: 'm1', text: 'Looking at ' }),
      ev({ type: 'text_delta', messageId: 'm1', text: 'the project' }),
      usage(100, 20),
    ]);
    expect(view.planner.items).toMatchObject([
      { kind: 'message', text: 'Looking at the project' },
    ]);
    expect(view.planner.tokens).toBe(120);
    expect(view.totals.tokens).toBe(120);
  });

  it('shows the open gate with its id, message and details', () => {
    const run = runOf({
      status: 'awaiting_plan_approval',
      gate: { kind: 'plan_approval' },
      plan: withTasks(task('t1'), task('t2')),
    });
    const view = play([
      saved(run),
      {
        type: 'pipeline_gate',
        runId: 'r1',
        gateId: 'g1',
        kind: 'plan_approval',
        message: 'Check the plan.',
      },
    ]);
    expect(view.gate).toMatchObject({
      kind: 'plan_approval',
      gateId: 'g1',
      message: 'Check the plan.',
    });
    expect(view.tasks).toHaveLength(2);
  });

  it('knows the gate when the saved run arrives after the gate message', () => {
    const run = runOf({
      status: 'awaiting_decision',
      gate: { kind: 'budget', explanation: 'limit' },
    });
    const view = play([
      saved(runOf()),
      ev({
        type: 'gate_waiting',
        gateId: 'g9',
        kind: 'budget',
        message: 'Stop or go on.',
      }),
      saved(run),
    ]);
    expect(view.gate).toMatchObject({
      kind: 'budget',
      gateId: 'g9',
      message: 'Stop or go on.',
    });
  });

  it('has no gate once the run moves on', () => {
    const view = play([
      saved(runOf({ status: 'awaiting_plan_approval', gate: { kind: 'plan_approval' } })),
      {
        type: 'pipeline_gate',
        runId: 'r1',
        gateId: 'g1',
        kind: 'plan_approval',
        message: 'm',
      },
      saved(runOf()),
    ]);
    expect(view.gate).toBeUndefined();
    expect(view.pending).toBeUndefined();
  });
});

// ---- tasks and lanes ------------------------------------------------------------------

const firstTry = (): Step[] => [
  saved(runOf()),
  start('architect', 2_000),
  ev({ type: 'message_start', messageId: 'a1', role: 'assistant' }),
  ev({ type: 'text_delta', messageId: 'a1', text: 'Plan: add sum.ts' }),
  usage(1000, 200, 0.01),
  end('architect', 4_000),
  start('tester', 4_000),
  usage(500, 100, 0.005),
  end('tester', 6_000),
  saved(runOf({ plan: withTasks(task('t1', 'testing')) })),
  verifyStart(6_000),
  verifyEnd(7_000, false), // baseline: failing is expected
  saved(runOf({ plan: withTasks(task('t1', 'developing', 1)) })),
  start('developer', 7_000),
  ev({
    type: 'tool_requested',
    call: { id: 'c1', name: 'write_file', input: { path: 'src/sum.ts' } },
  }),
  ev({ type: 'tool_result', toolUseId: 'c1', content: 'wrote 3 lines', isError: false }),
  usage(2000, 400, 0.02),
  end('developer', 12_000),
  saved(runOf({ plan: withTasks(task('t1', 'verifying', 1)) })),
  verifyStart(12_000),
  verifyEnd(14_000, true),
  start('reviewer', 14_000),
  usage(800, 50, 0.004),
  end('reviewer', 16_000),
  saved(runOf({ plan: withTasks(task('t1', 'passed', 1)) })),
];

describe('pipeline view: one task from start to pass', () => {
  const view = play(firstTry());

  it('shows each lane with its status, attempt count, time and tokens', () => {
    for (const name of ['architect', 'tester', 'developer', 'verify', 'reviewer']) {
      expect(lane(view, name).status, name).toBe('done');
    }
    expect(lane(view, 'architect')).toMatchObject({ runs: 1, tokens: 1200 });
    expect(laneMs(lane(view, 'architect'), 99_999)).toBe(2_000);
    expect(laneMs(lane(view, 'developer'), 99_999)).toBe(5_000);
    expect(lane(view, 'developer').tokens).toBe(2400);
    expect(lane(view, 'reviewer').tokens).toBe(850);
    expect(view.tasks[0]).toMatchObject({ status: 'passed', attempts: 1 });
  });

  it('keeps each role’s messages and tool cards for when a lane is clicked', () => {
    expect(lane(view, 'architect').items).toMatchObject([
      { kind: 'message', role: 'assistant', text: 'Plan: add sum.ts' },
    ]);
    expect(lane(view, 'developer').items).toMatchObject([
      {
        kind: 'tool',
        name: 'write_file',
        status: 'done',
        target: 'src/sum.ts',
        result: 'wrote 3 lines',
      },
    ]);
  });

  it('marks the first test run as the baseline and the second as the real check', () => {
    expect(lane(view, 'verify').items).toMatchObject([
      { kind: 'verify', baseline: true, status: 'failed', exitCode: 1 },
      {
        kind: 'verify',
        baseline: false,
        status: 'passed',
        exitCode: 0,
        outputTail: '1 passed',
      },
    ]);
    expect(lane(view, 'verify').runs).toBe(2);
  });

  it('adds up tokens and money over all roles, counting each role’s session once', () => {
    expect(view.totals.tokens).toBe(1200 + 600 + 2400 + 850);
    expect(view.totals.costUsd).toBeCloseTo(0.01 + 0.005 + 0.02 + 0.004, 6);
    expect(view.totals.costKnown).toBe(true);
  });
});

describe('pipeline view: a task that needs another try', () => {
  it('counts a second Developer attempt and shows the failed check and the retry', () => {
    const view = play([
      saved(runOf()),
      start('architect', 2_000),
      end('architect', 3_000),
      start('tester', 3_000),
      end('tester', 4_000),
      verifyStart(4_000),
      verifyEnd(5_000, false),
      start('developer', 5_000),
      end('developer', 8_000),
      verifyStart(8_000),
      verifyEnd(9_000, false),
      [9_000, ev({ type: 'retry', taskId: 't1', attempt: 2, reason: '1 test failed' })],
      start('developer', 9_000),
      end('developer', 12_000),
      verifyStart(12_000),
      verifyEnd(13_000, true),
    ]);
    expect(lane(view, 'developer')).toMatchObject({ runs: 2 });
    expect(lane(view, 'developer').items).toContainEqual(
      expect.objectContaining({ kind: 'retry', attempt: 2, reason: '1 test failed' }),
    );
    expect(
      lane(view, 'verify').items.map((i) => (i.kind === 'verify' ? i.status : '')),
    ).toEqual(['failed', 'failed', 'passed']);
    expect(lane(view, 'verify').status).toBe('done');
    expect(laneMs(lane(view, 'developer'), 99_999)).toBe(6_000);
  });

  it('counts a Reviewer that asked for changes and then approved', () => {
    const view = play([
      saved(runOf()),
      start('developer', 2_000),
      end('developer', 3_000),
      start('reviewer', 3_000),
      end('reviewer', 4_000),
      start('developer', 4_000),
      end('developer', 5_000),
      start('reviewer', 5_000),
      end('reviewer', 6_000),
    ]);
    expect(lane(view, 'reviewer')).toMatchObject({ runs: 2, status: 'done' });
    expect(lane(view, 'developer').runs).toBe(2);
  });

  it('shows the lane that was working while it is working, with a growing time', () => {
    const view = play([saved(runOf()), start('developer', 2_000)]);
    expect(lane(view, 'developer').status).toBe('running');
    expect(laneMs(lane(view, 'developer'), 5_500)).toBe(3_500);
    expect(view.phase).toBe('running');
  });
});

describe('pipeline view: when a task fails', () => {
  it('shows the retries gate, the failed lane and the plain explanation', () => {
    const run = runOf({
      status: 'awaiting_decision',
      plan: withTasks(task('t1', 'failed', 3)),
      gate: {
        kind: 'task_failed',
        taskId: 't1',
        attempts: 3,
        explanation: 'The tests still fail.',
      },
    });
    const view = play([
      saved(runOf()),
      start('developer', 2_000),
      end('developer', 3_000),
      verifyStart(3_000),
      verifyEnd(4_000, false),
      saved(run),
      {
        type: 'pipeline_gate',
        runId: 'r1',
        gateId: 'g2',
        kind: 'task_failed',
        message: 'A task did not pass.',
      },
    ]);
    expect(view.phase).toBe('paused');
    expect(view.gate).toMatchObject({
      kind: 'task_failed',
      gateId: 'g2',
      data: { taskId: 't1', attempts: 3, explanation: 'The tests still fail.' },
    });
    expect(lane(view, 'verify').status).toBe('failed');
    expect(view.tasks[0]).toMatchObject({ status: 'failed', attempts: 3 });
  });

  it('shows a skipped task with nothing running and the other lanes untouched', () => {
    const view = play([
      saved(runOf()),
      start('developer', 2_000),
      saved(runOf({ plan: withTasks(task('t1', 'skipped', 1)) })),
    ]);
    expect(lane(view, 'developer').status).toBe('skipped');
    expect(lane(view, 'architect').status).toBe('idle');
  });
});

describe('pipeline view: warnings, unverified runs and checkpoints', () => {
  it('shows a tamper warning from the saved run once, even if an event said it too', () => {
    const message = 'tests/sum.test.ts was changed by the developer';
    const view = play([
      saved(runOf()),
      ev({ type: 'warning', message }),
      saved(runOf({ warnings: [{ kind: 'tamper', message, taskId: 't1' }] })),
    ]);
    expect(view.warnings).toEqual([{ kind: 'tamper', message, taskId: 't1' }]);
  });

  it('labels an unverified run and shows the skipped Tester', () => {
    const view = play([
      saved(
        runOf({
          unverified: true,
          warnings: [
            { kind: 'unverified', message: 'You chose to go without automated tests.' },
          ],
          plan: withTasks(task('t1', 'passed', 1)),
        }),
      ),
    ]);
    expect(view.run?.unverified).toBe(true);
    expect(view.warnings[0]?.kind).toBe('unverified');
    expect(lane(view, 'tester').status).toBe('skipped');
  });

  it('lists checkpoints with their labels, and the saved ones that have none', () => {
    const view = play([
      saved(runOf({ checkpoints: ['cp1', 'cp2'], startCheckpoint: 'cp1' })),
      ev({ type: 'checkpoint_created', checkpointId: 'cp1', label: 'start of run' }),
    ]);
    expect(view.checkpoints).toEqual([
      { id: 'cp1', label: 'start of run' },
      { id: 'cp2', label: 'checkpoint' },
    ]);
  });
});

describe('pipeline view: the final check, the end and totals', () => {
  it('puts the check of the whole project in its own lane, then shows the accept gate', () => {
    const view = play([
      saved(runOf({ plan: withTasks(task('t1', 'passed', 1)) })),
      start('reviewer', 2_000),
      end('reviewer', 3_000),
      saved(runOf({ status: 'verifying', plan: withTasks(task('t1', 'passed', 1)) })),
      verifyStart(3_500),
      verifyEnd(5_000, true),
      saved(
        runOf({
          status: 'awaiting_decision',
          plan: withTasks(task('t1', 'passed', 1)),
          gate: { kind: 'accept_result', summary: '1 of 1 tasks passed.', passed: true },
        }),
      ),
    ]);
    expect(view.final).toMatchObject({ status: 'done', runs: 1 });
    expect(view.final.items).toMatchObject([
      { kind: 'verify', baseline: false, status: 'passed' },
    ]);
    expect(lane(view, 'verify').runs).toBe(0);
    expect(view.gate).toMatchObject({ kind: 'accept_result', data: { passed: true } });
  });

  it('stops the clock when the run ends and closes anything still running', () => {
    const view = play([
      saved(runOf()),
      start('developer', 2_000),
      saved(runOf({ status: 'stopped', finishedAt: 9_000 }), false),
    ]);
    expect(view.phase).toBe('stopped');
    expect(lane(view, 'developer').status).toBe('stopped');
    expect(elapsedMs(view, 99_999)).toBe(8_000);
    expect(view.current).toBeUndefined();
  });

  it('counts time up to now while the run is going', () => {
    expect(elapsedMs(play([saved(runOf())]), 4_500)).toBe(3_500);
    expect(elapsedMs(emptyPipeline(), 4_500)).toBe(0);
  });

  it('says the money is "at least" when a price is unknown, and marks guesses', () => {
    const view = play([
      saved(runOf()),
      start('developer', 2_000),
      ev({ type: 'usage', usage: { in: 10, out: 5, estimated: true } }),
    ]);
    expect(view.totals).toMatchObject({ tokens: 15, costKnown: false, estimated: true });
  });

  it('restarts the money count for each role session', () => {
    const view = play([
      saved(runOf()),
      start('architect', 2_000),
      usage(1, 1, 0.5),
      usage(1, 1, 1.0),
      end('architect', 3_000),
      start('tester', 3_000),
      usage(1, 1, 0.2),
    ]);
    expect(view.totals.costUsd).toBeCloseTo(1.2, 6);
  });
});

describe('pipeline view: tool cards and approvals inside a lane', () => {
  it('shows a denied tool as failed with the reason', () => {
    const view = play([
      saved(runOf()),
      start('developer', 2_000),
      ev({
        type: 'tool_requested',
        call: { id: 'c1', name: 'execute_command', input: { command: 'rm -rf /' } },
      }),
      ev({
        type: 'tool_denied',
        toolUseId: 'c1',
        reason: 'That command is not allowed.',
      }),
    ]);
    expect(lane(view, 'developer').items).toMatchObject([
      {
        kind: 'tool',
        status: 'failed',
        target: 'rm -rf /',
        result: 'That command is not allowed.',
      },
    ]);
  });

  it('keeps two calls with the same id apart', () => {
    const view = play([
      saved(runOf()),
      start('developer', 2_000),
      ev({
        type: 'tool_requested',
        call: { id: 'c1', name: 'read_file', input: { path: 'a' } },
      }),
      ev({ type: 'tool_result', toolUseId: 'c1', content: 'A', isError: false }),
      ev({
        type: 'tool_requested',
        call: { id: 'c1', name: 'read_file', input: { path: 'b' } },
      }),
      ev({ type: 'tool_result', toolUseId: 'c1', content: 'B', isError: true }),
    ]);
    const items = lane(view, 'developer').items;
    expect(
      items.map((i) => (i.kind === 'tool' ? [i.target, i.status, i.result] : [])),
    ).toEqual([
      ['a', 'done', 'A'],
      ['b', 'failed', 'B'],
    ]);
    expect(new Set(items.map((i) => i.id)).size).toBe(2);
  });

  it('shows an approval card as pending until it is settled', () => {
    const view = play([
      saved(runOf()),
      start('developer', 2_000),
      ev({
        type: 'approval_requested',
        approval: { id: 'ap1', title: 'Run npm install', risk: 'exec-other' },
      }),
    ]);
    expect(lane(view, 'developer').items).toMatchObject([
      { kind: 'approval', id: 'ap1', status: 'pending', card: { risk: 'exec-other' } },
    ]);
    const settled = play(
      [ev({ type: 'approval_settled', id: 'ap1', outcome: 'rejected', note: 'no' })],
      view,
    );
    expect(lane(settled, 'developer').items).toMatchObject([
      { kind: 'approval', status: 'rejected', note: 'no' },
    ]);
  });

  it('takes a half reply off the screen when it is asked for again', () => {
    const view = play([
      saved(runOf()),
      start('tester', 2_000),
      ev({ type: 'message_start', messageId: 'm1', role: 'assistant' }),
      ev({ type: 'text_delta', messageId: 'm1', text: 'half' }),
      ev({ type: 'message_discarded', messageId: 'm1' }),
    ]);
    expect(lane(view, 'tester').items).toEqual([]);
  });
});

describe('pipeline view: what is ignored', () => {
  it('ignores events of another run, unknown events and malformed ones', () => {
    const before = play([saved(runOf()), start('developer', 2_000)]);
    const after = play(
      [
        ev({ type: 'warning', message: 'x' }, 'other-run'),
        ev({ type: 'something_new', value: 1 }),
        ev({ type: 'usage', usage: 'lots' }),
        ev({ type: 'role_started', role: 'developer' }), // no task
        ev({ type: 'role_started', role: 'docs', taskId: 't1' }), // a custom role has no lane
        ev({ type: 'role_started', role: 'developer', taskId: 'not-in-plan' }),
      ],
      before,
    );
    expect(after.warnings).toEqual([]);
    expect(after.totals.tokens).toBe(0);
    expect(lane(after, 'developer').runs).toBe(1);
    expect(after.tasks).toHaveLength(1);
  });

  it('ignores a gate message for a different run', () => {
    const view = play([
      saved(runOf({ status: 'awaiting_plan_approval', gate: { kind: 'plan_approval' } })),
      {
        type: 'pipeline_gate',
        runId: 'zzz',
        gateId: 'g1',
        kind: 'plan_approval',
        message: 'm',
      },
    ]);
    expect(view.gate?.gateId).toBeUndefined();
  });

  it('does not change anything it was given', () => {
    const start0 = play([saved(runOf())]);
    const frozen = JSON.stringify(start0);
    reducePipeline(
      start0,
      ev({ type: 'role_started', role: 'architect', taskId: 't1' }),
      5,
    );
    reducePipeline(start0, ev({ type: 'usage', usage: { in: 1, out: 1 } }), 5);
    expect(JSON.stringify(start0)).toBe(frozen);
  });
});

describe('pipeline view: the list of saved runs', () => {
  it('keeps the list while the run on screen changes, and shows that it failed to load', () => {
    const runs = [
      {
        id: 'r1',
        requirement: 'x',
        status: 'completed' as const,
        startedAt: 1,
        finishedAt: 2,
      },
    ];
    const view = play([{ type: 'pipeline_runs', runs }, saved(runOf({ id: 'r2' }))]);
    expect(view.runs).toEqual(runs);
    const failed = play([{ type: 'pipeline_runs', runs: [], failed: true }]);
    expect(failed).toMatchObject({ runs: [], runsFailed: true });
    expect(emptyPipeline().runs).toBeUndefined(); // still loading
  });
});

describe('pipeline view: a run that is resumed', () => {
  it('carries on counting in the same run after it was stopped and resumed', () => {
    const view = play([
      saved(runOf()),
      start('developer', 2_000),
      usage(100, 0, 0.1),
      end('developer', 4_000),
      saved(runOf({ plan: withTasks(task('t1', 'developing', 1)) }), false),
    ]);
    expect(view.phase).toBe('interrupted');
    const resumed = play(
      [
        saved(runOf({ plan: withTasks(task('t1', 'pending', 1)) }), true), // the task starts again
        start('architect', 10_000),
        end('architect', 11_000),
        start('developer', 11_000),
        usage(50, 0, 0.05),
        end('developer', 13_000),
      ],
      view,
    );
    expect(resumed.runId).toBe('r1');
    expect(resumed.phase).toBe('running');
    expect(lane(resumed, 'developer')).toMatchObject({
      runs: 2,
      tokens: 150,
      status: 'done',
    });
    expect(laneMs(lane(resumed, 'developer'), 99_999)).toBe(4_000);
    expect(resumed.totals).toMatchObject({ tokens: 150 });
    expect(resumed.totals.costUsd).toBeCloseTo(0.15, 6);
  });

  it('keeps the warnings and the notice of the same run', () => {
    const view = play([
      saved(runOf({ warnings: [{ kind: 'other', message: 'was interrupted' }] }), false),
      { type: 'pipeline_notice', level: 'info', text: 'Resuming' },
      saved(runOf({ warnings: [{ kind: 'other', message: 'was interrupted' }] }), true),
    ]);
    expect(view.warnings).toHaveLength(1);
    expect(view.notice?.text).toBe('Resuming');
  });
});

describe('pipeline view: a view that was reloaded while a task was working', () => {
  const mid = (status: string) =>
    runOf({ plan: withTasks(task('t1', status, status === 'testing' ? 0 : 1)) });

  it('still sends a check to the right task and knows whether it is the baseline', () => {
    const baseline = play([
      saved(mid('testing')),
      verifyStart(2_000),
      verifyEnd(3_000, false),
    ]);
    expect(lane(baseline, 'verify').items).toMatchObject([{ baseline: true }]);
    const real = play([
      saved(mid('verifying')),
      verifyStart(2_000),
      verifyEnd(3_000, true),
    ]);
    expect(lane(real, 'verify').items).toMatchObject([
      { baseline: false, status: 'passed' },
    ]);
  });

  it('does not call the lanes of a finished task "skipped" just because it did not see them run', () => {
    const view = play([saved(runOf({ plan: withTasks(task('t1', 'passed', 2)) }))]);
    for (const name of ['architect', 'tester', 'developer', 'verify', 'reviewer']) {
      expect(lane(view, name).status, name).toBe('done');
    }
  });

  it('marks a lane failed for a failed task even when it never saw the task run', () => {
    const view = play([saved(runOf({ plan: withTasks(task('t1', 'failed', 3)) }))]);
    expect(lane(view, 'developer').status).toBe('failed');
  });
});

describe('pipeline view: limits and edge cases', () => {
  it('keeps a lane to its last items and a message to a sane length', () => {
    const steps: Step[] = [saved(runOf()), start('developer', 2_000)];
    for (let i = 0; i < 450; i++) {
      steps.push(
        ev({
          type: 'tool_requested',
          call: { id: 'c' + i, name: 'read_file', input: { path: 'f' + i } },
        }),
      );
    }
    steps.push(ev({ type: 'message_start', messageId: 'big', role: 'assistant' }));
    for (let i = 0; i < 8; i++) {
      steps.push(ev({ type: 'text_delta', messageId: 'big', text: 'x'.repeat(10_000) }));
    }
    const view = play(steps);
    const items = lane(view, 'developer').items;
    expect(items).toHaveLength(400);
    const big = items.at(-1);
    expect(big?.kind === 'message' && big.text.length).toBe(50_000);
  });

  it('counts the planner’s second try from zero instead of losing its cost', () => {
    const view = play([
      saved(runOf({ status: 'planning', plan: undefined })),
      usage(10, 0, 0.3),
      usage(10, 0, 0.1), // the meter started again for the second run
    ]);
    expect(view.totals.costUsd).toBeCloseTo(0.4, 6);
  });

  it('does not answer a new gate with the id of an earlier gate of the same kind', () => {
    const failed = (taskId: string) =>
      runOf({
        status: 'awaiting_decision',
        plan: withTasks(task('t1', 'failed', 3), task('t2', 'failed', 3)),
        gate: { kind: 'task_failed', taskId, attempts: 3, explanation: 'e' },
      });
    const view = play([
      saved(failed('t1')),
      {
        type: 'pipeline_gate',
        runId: 'r1',
        gateId: 'g1',
        kind: 'task_failed',
        message: 'one',
      },
      saved(failed('t2')), // another task failed; its gate message has not come yet
    ]);
    expect(view.gate).toMatchObject({ data: { taskId: 't2' } });
    expect(view.gate?.gateId).toBeUndefined();
  });

  it('takes the saved kind of a warning that an event announced first', () => {
    const message = 'tests were changed';
    const view = play([
      saved(runOf()),
      ev({ type: 'warning', message }),
      saved(runOf({ warnings: [{ kind: 'tamper', message }] })),
    ]);
    expect(view.warnings).toEqual([{ kind: 'tamper', message }]);
  });

  it('closes the working lane when the run says it finished, even before the saved run arrives', () => {
    const view = play([
      saved(runOf()),
      start('developer', 2_000),
      ev({ type: 'run_finished', status: 'stopped' }),
    ]);
    expect(lane(view, 'developer').status).toBe('stopped');
    expect(view.current).toBeUndefined();
  });

  it('never changes a view it has already produced (checked with frozen objects)', () => {
    const deepFreeze = <T>(value: T): T => {
      if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        Object.freeze(value);
        Object.values(value).forEach(deepFreeze);
      }
      return value;
    };
    let view = deepFreeze(emptyPipeline());
    let now = 1_000;
    const stream: PipelineToWebview[] = [
      saved(runOf()),
      ev({ type: 'role_started', role: 'tester', taskId: 't1' }),
      ev({ type: 'message_start', messageId: 'm', role: 'assistant' }),
      ev({ type: 'text_delta', messageId: 'm', text: 'hi' }),
      ev({
        type: 'tool_requested',
        call: { id: 'c', name: 'read_file', input: { path: 'a' } },
      }),
      ev({ type: 'tool_result', toolUseId: 'c', content: 'x', isError: false }),
      ev({
        type: 'usage',
        usage: { in: 1, out: 1 },
        meter: { spentUsd: 1, total: { costUsd: 1 } },
      }),
      ev({ type: 'approval_requested', approval: { id: 'a', title: 't' } }),
      ev({ type: 'approval_settled', id: 'a', outcome: 'approved' }),
      ev({ type: 'verify_started', command: 'npm test' }),
      ev({
        type: 'verify_result',
        command: 'npm test',
        passed: true,
        exitCode: 0,
        outputTail: '',
      }),
      ev({ type: 'checkpoint_created', checkpointId: 'cp', label: 'l' }),
      ev({ type: 'warning', message: 'w' }),
      ev({ type: 'role_finished', role: 'tester', taskId: 't1' }),
      {
        type: 'pipeline_gate',
        runId: 'r1',
        gateId: 'g',
        kind: 'plan_approval',
        message: 'm',
      },
      saved(runOf({ status: 'stopped', finishedAt: 5_000 }), false),
    ];
    for (const message of stream) {
      now += 100;
      view = deepFreeze(reducePipeline(view, message, now));
    }
    expect(view.phase).toBe('stopped');
  });
});
