/**
 * The pipeline screen as a pure function: the saved run plus the events so far give
 * what to show. Nothing here reads a clock; the caller passes `now` with each message.
 */
import type { PipelineToWebview, RunView } from '../pipelineProtocol';
import { applyEvent, parseEvent } from './pipelineEvents';
import { emptyLane, emptyLanes, endLane } from './pipelineLanes';
import type { Lane, PipelineView, Phase, TaskView } from './pipelineTypes';

export type {
  GateView,
  Lane,
  LaneItem,
  LaneName,
  PipelineView,
  ReportState,
  Phase,
  TaskView,
} from './pipelineTypes';
export { LANES } from './pipelineTypes';
export { laneMs } from './pipelineLanes';

const IN_STEP = ['architecting', 'testing', 'developing', 'verifying', 'reviewing'];

const NO_TOTALS = { tokens: 0, costUsd: 0, costKnown: true, estimated: false };

export function emptyPipeline(): PipelineView {
  return {
    active: false,
    starting: false,
    phase: 'empty',
    tasks: [],
    planner: emptyLane('planner'),
    approvals: [],
    final: emptyLane('final'),
    warnings: [],
    checkpoints: [],
    runsFailed: false,
    totals: NO_TOTALS,
    lastSpent: 0,
  };
}

/** The person pressed Start and nothing has come back yet. */
export function markStarting(view: PipelineView): PipelineView {
  return withPhase({ ...view, starting: true, notice: undefined });
}

/** The Report tab asked for the report: show that it is on its way. */
export function markReportLoading(view: PipelineView, runId: string): PipelineView {
  return { ...view, report: { runId, state: 'loading' } };
}

/** Saved runs of another run on screen must not leak in: a new run starts clean. */
function freshFor(view: PipelineView): PipelineView {
  const { runs, runsFailed } = view;
  return { ...emptyPipeline(), ...(runs && { runs }), runsFailed };
}

function phaseOf(view: PipelineView): Phase {
  const { run, active } = view;
  if (!run) return view.starting ? 'loading' : 'empty';
  switch (run.status) {
    case 'planning':
      return active ? 'planning' : 'interrupted';
    case 'awaiting_plan_approval':
    case 'awaiting_decision':
      return active ? 'paused' : 'interrupted';
    case 'running':
    case 'verifying':
      return active ? 'running' : 'interrupted';
    case 'completed':
    case 'stopped':
    case 'failed':
      return run.status;
  }
}

const withPhase = (view: PipelineView): PipelineView => ({
  ...view,
  phase: phaseOf(view),
});

function taskFrom(saved: RunView['plan'] & object, at: number, old?: TaskView): TaskView {
  const t = saved.tasks[at] as NonNullable<(typeof saved.tasks)[number]>;
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    doneWhen: t.doneWhen,
    status: t.status,
    attempts: t.attempts,
    lanes: old?.lanes ?? emptyLanes(),
    ...(old?.lastLane && { lastLane: old.lastLane }),
  };
}

/** What the saved task status says about lanes that cannot know it themselves. */
function settleLanes(
  task: TaskView,
  now: number,
  runEnded: boolean,
  unverified: boolean,
): TaskView {
  const lanes = { ...task.lanes };
  const names = Object.keys(lanes) as (keyof typeof lanes)[];
  if (runEnded && task.status !== 'passed' && task.status !== 'skipped') {
    // The run is over: whatever was still working did not finish.
    for (const name of names) {
      const lane = lanes[name];
      if (lane.status === 'running') lanes[name] = endLane(lane, now, 'stopped');
    }
  }
  if (task.status === 'passed') {
    for (const name of names) {
      const lane = lanes[name];
      if (lane.status === 'running') lanes[name] = endLane(lane, now, 'done');
      // A lane this view never saw (after a reload) did run; only an unverified run
      // honestly skips the Tester and the test runs.
      else if (
        lane.runs === 0 &&
        unverified &&
        (name === 'tester' || name === 'verify')
      ) {
        lanes[name] = { ...lane, status: 'skipped' };
      } else if (lane.status === 'idle') lanes[name] = { ...lane, status: 'done' };
    }
  } else if (task.status === 'skipped') {
    for (const name of names) {
      const lane = lanes[name];
      lanes[name] = lane.status === 'running' ? endLane(lane, now, 'skipped') : lane;
    }
  } else if (task.status === 'failed') {
    // Where it stopped; after a reload nothing says, and the Developer is the likely one.
    const at = task.lastLane ?? 'developer';
    const lane = lanes[at];
    lanes[at] =
      lane.status === 'running'
        ? endLane(lane, now, 'failed')
        : { ...lane, status: 'failed' };
  }
  return { ...task, lanes };
}

function onRun(
  view: PipelineView,
  run: RunView,
  active: boolean,
  now: number,
): PipelineView {
  const same = view.runId === run.id;
  const base = same ? view : freshFor(view);
  const finished = ['completed', 'stopped', 'failed'].includes(run.status);
  const tasks = (run.plan?.tasks ?? []).map((_, at) => {
    const plan = run.plan as NonNullable<typeof run.plan>;
    const old = base.tasks.find((t) => t.id === plan.tasks[at]?.id);
    return settleLanes(taskFrom(plan, at, old), now, finished, run.unverified === true);
  });
  // The saved warnings are the truth; events may have added others before they were saved.
  const warnings = [
    ...run.warnings.map(({ kind, message, taskId }) => ({
      kind,
      message,
      ...(taskId && { taskId }),
    })),
  ];
  for (const w of base.warnings) {
    if (!warnings.some((x) => x.message === w.message)) warnings.push(w);
  }
  // The id shown last belongs to the gate it was shown for: a new gate of the same kind
  // (another task failed) must not be answered with the old id.
  const data = run.gate as Record<string, unknown> | undefined;
  const sameGate =
    !base.gate ||
    (base.gate.kind === data?.kind && base.gate.data.taskId === data?.taskId);
  const kept = data && sameGate ? base.pending : undefined;
  const pending = kept && kept.kind === data?.kind ? kept : undefined;
  const gate = data
    ? {
        kind: String(data.kind),
        message: pending?.message ?? '',
        data,
        ...(pending && { gateId: pending.gateId }),
      }
    : undefined;
  // After a reload the task being worked on is the one the saved run says is in a step.
  const working = tasks.find((t) => IN_STEP.includes(t.status));
  // A finished run has nothing running, whatever the events last said.
  const checkpoints = [...base.checkpoints];
  for (const id of run.checkpoints) {
    if (!checkpoints.some((c) => c.id === id))
      checkpoints.push({ id, label: 'checkpoint' });
  }
  return withPhase({
    ...base,
    runId: run.id,
    run,
    active,
    starting: false,
    tasks,
    warnings,
    checkpoints,
    gate,
    pending: kept,
    ...(base.lastTaskId === undefined && working && { lastTaskId: working.id }),
    ...(finished && {
      current: undefined,
      planner: closed(base.planner, now),
      final: closed(base.final, now),
    }),
    notice: same ? base.notice : undefined,
  });
}

const closed = (lane: Lane, now: number): Lane =>
  lane.status === 'running' ? endLane(lane, now, 'done') : lane;

export function reducePipeline(
  view: PipelineView,
  message: PipelineToWebview,
  now: number,
): PipelineView {
  switch (message.type) {
    case 'pipeline_run':
      return onRun(view, message.run, message.active, now);
    case 'pipeline_event': {
      if (message.runId !== view.runId) return view;
      const event = parseEvent(message.event);
      return event ? withPhase(applyEvent(view, event, now)) : view;
    }
    case 'pipeline_gate': {
      if (message.runId !== view.runId) return view;
      const pending = {
        gateId: message.gateId,
        kind: message.kind,
        message: message.message,
      };
      const gate =
        view.gate && view.gate.kind === message.kind
          ? { ...view.gate, gateId: message.gateId, message: message.message }
          : view.gate;
      return { ...view, pending, ...(gate && { gate }) };
    }
    case 'pipeline_report':
      // An answer for another run than the one on screen is of no use.
      if (message.runId !== view.runId) return view;
      return {
        ...view,
        report: message.failed
          ? { runId: message.runId, state: 'failed' }
          : message.report
            ? { runId: message.runId, state: 'ready', data: message.report }
            : { runId: message.runId, state: 'missing' },
      };
    case 'pipeline_runs':
      return { ...view, runs: message.runs, runsFailed: message.failed === true };
    case 'pipeline_notice':
      return {
        ...view,
        starting: false,
        notice: {
          level: message.level,
          text: message.text,
          ...(message.fix && { fix: message.fix }),
        },
        phase: phaseOf({ ...view, starting: false }),
      };
  }
}

/** Milliseconds since the run began, up to its end when it has one. */
export function elapsedMs(view: PipelineView, now: number): number {
  const run = view.run;
  if (!run) return 0;
  return Math.max(0, (run.finishedAt ?? now) - run.startedAt);
}
