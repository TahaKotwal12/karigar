/**
 * Turns the events of a run into lane contents. Only the events the screen needs are
 * read, each one checked; anything else (or anything malformed) is ignored.
 */
import * as z from 'zod';
import { addItem, changeItem, endLane, startLane, updateLane } from './pipelineLanes';
import { applyConversation } from './pipelineConversation';
import type { LaneName, PipelineView, Ref } from './pipelineTypes';
import { LANES } from './pipelineTypes';

const text = z.string().max(200_000);
const id = z.string().max(500);

const known = z.discriminatedUnion('type', [
  z.looseObject({ type: z.literal('run_started') }),
  z.looseObject({ type: z.literal('role_started'), role: id, taskId: id.optional() }),
  z.looseObject({ type: z.literal('role_finished'), role: id, taskId: id.optional() }),
  z.looseObject({ type: z.literal('verify_started'), command: text }),
  z.looseObject({
    type: z.literal('verify_result'),
    command: text,
    passed: z.boolean(),
    exitCode: z.number().nullable(),
    outputTail: text,
  }),
  z.looseObject({
    type: z.literal('retry'),
    taskId: id,
    attempt: z.number(),
    reason: text,
  }),
  z.looseObject({
    type: z.literal('message_start'),
    messageId: id,
    role: z.enum(['user', 'assistant']),
  }),
  z.looseObject({ type: z.literal('text_delta'), messageId: id, text }),
  z.looseObject({ type: z.literal('message_discarded'), messageId: id }),
  z.looseObject({
    type: z.literal('tool_requested'),
    call: z.looseObject({ id, name: id, input: z.unknown() }),
  }),
  z.looseObject({
    type: z.literal('tool_result'),
    toolUseId: id,
    content: text,
    isError: z.boolean(),
  }),
  z.looseObject({
    type: z.literal('tool_denied'),
    toolUseId: id,
    reason: text.optional(),
  }),
  z.looseObject({
    type: z.literal('approval_requested'),
    approval: z.looseObject({ id, title: text }),
  }),
  z.looseObject({
    type: z.literal('approval_settled'),
    id,
    outcome: z.enum(['approved', 'rejected', 'cancelled']),
    note: text.optional(),
  }),
  z.looseObject({
    type: z.literal('usage'),
    usage: z.looseObject({
      in: z.number(),
      out: z.number(),
      estimated: z.boolean().optional(),
    }),
    meter: z
      .looseObject({
        spentUsd: z.number(),
        total: z.looseObject({ costUsd: z.number().optional() }),
      })
      .optional(),
  }),
  z.looseObject({ type: z.literal('checkpoint_created'), checkpointId: id, label: id }),
  z.looseObject({ type: z.literal('warning'), message: text }),
  z.looseObject({ type: z.literal('provider_waiting'), message: text }),
  z.looseObject({
    type: z.literal('run_finished'),
    status: z.enum(['completed', 'stopped', 'failed', 'interrupted']),
  }),
  z.looseObject({
    type: z.literal('error'),
    userMessage: text,
    fix: text.optional(),
  }),
  z.looseObject({
    type: z.literal('gate_waiting'),
    gateId: id,
    kind: id,
    message: text,
  }),
]);

export type KnownEvent = z.infer<typeof known>;
export const parseEvent = (event: unknown): KnownEvent | undefined =>
  known.safeParse(event).data;

const isLane = (role: string): role is LaneName =>
  (LANES as readonly string[]).includes(role) && role !== 'verify';

/** Where the next message, tool or usage belongs. */
function activeRef(view: PipelineView): Ref | undefined {
  if (view.current) return view.current;
  // The planner works before any role starts.
  if (view.run?.status === 'planning') return { kind: 'planner' };
  return undefined;
}

/** The check of one task's tests, or of the whole project at the end. */
function verifyRef(view: PipelineView): Ref | undefined {
  if (view.run?.status === 'verifying') return { kind: 'final' };
  return view.lastTaskId
    ? { kind: 'task', taskId: view.lastTaskId, lane: 'verify' }
    : undefined;
}

/**
 * The baseline run happens while the saved task is in its testing step (before the
 * Developer). The saved status is used, not what this view has seen, so a reloaded view
 * labels it right.
 */
function isBaseline(view: PipelineView): boolean {
  const task = view.tasks.find((t) => t.id === view.lastTaskId);
  return task?.status === 'testing' && view.run?.status !== 'verifying';
}

function onUsage(view: PipelineView, event: Extract<KnownEvent, { type: 'usage' }>) {
  const tokens = event.usage.in + event.usage.out;
  const spent = event.meter?.spentUsd;
  // The meter counts a whole role session, so only the new part is added.
  // The meter starts again from zero on each run of a session (the planner is asked twice
  // when its first plan is bad), so a lower number is a new start, not a refund.
  const money =
    spent === undefined ? 0 : spent >= view.lastSpent ? spent - view.lastSpent : spent;
  const complete = spent !== undefined && event.meter?.total.costUsd !== undefined;
  const next: PipelineView = {
    ...view,
    lastSpent: spent ?? view.lastSpent,
    totals: {
      tokens: view.totals.tokens + tokens,
      costUsd: view.totals.costUsd + money,
      costKnown: view.totals.costKnown && complete,
      estimated: view.totals.estimated || event.usage.estimated === true,
    },
  };
  const ref = activeRef(view);
  return ref
    ? updateLane(next, ref, (lane) => ({
        ...lane,
        tokens: lane.tokens + tokens,
        costUsd: lane.costUsd + money,
      }))
    : next;
}

/** Kept apart from the lanes: a test run or a restore asks when no role is working. */
function waitingCards(view: PipelineView, event: KnownEvent): PipelineView {
  if (event.type === 'approval_requested') {
    const { id: cardId, title } = event.approval;
    const card = { kind: 'approval' as const, id: cardId, title, card: event.approval };
    const others = view.approvals.filter((a) => a.id !== cardId);
    return { ...view, approvals: [...others, { ...card, status: 'pending' as const }] };
  }
  if (event.type !== 'approval_settled') return view;
  return { ...view, approvals: view.approvals.filter((a) => a.id !== event.id) };
}

export function applyEvent(
  before: PipelineView,
  event: KnownEvent,
  now: number,
): PipelineView {
  // Anything new means that the pause is over.
  const view = waitingCards({ ...before, pause: undefined }, event);
  switch (event.type) {
    case 'run_started':
      return { ...view, lastSpent: 0 };
    case 'role_started': {
      if (event.role === 'planner') {
        const next = updateLane(view, { kind: 'planner' }, (l) => startLane(l, now));
        return { ...next, current: { kind: 'planner' }, lastSpent: 0 };
      }
      if (!isLane(event.role) || !event.taskId) return view;
      const ref: Ref = { kind: 'task', taskId: event.taskId, lane: event.role };
      const next = updateLane(view, ref, (l) => startLane(l, now));
      return { ...next, current: ref, lastTaskId: event.taskId, lastSpent: 0 };
    }
    case 'role_finished': {
      const ref = view.current;
      if (!ref) return view;
      return {
        ...updateLane(view, ref, (l) => endLane(l, now, 'done')),
        current: undefined,
      };
    }
    case 'verify_started': {
      const ref = verifyRef(view);
      if (!ref) return view;
      const baseline = isBaseline(view);
      const started = updateLane(view, ref, (lane) =>
        addItem(startLane(lane, now), {
          kind: 'verify',
          id: `verify-${lane.runs + 1}`,
          command: event.command,
          baseline,
          status: 'running',
        }),
      );
      return started;
    }
    case 'verify_result': {
      const ref = verifyRef(view);
      if (!ref) return view;
      return updateLane(view, ref, (lane) => {
        const closed = endLane(lane, now, event.passed ? 'done' : 'failed');
        return changeItem(
          closed,
          (item) => item.kind === 'verify' && item.status === 'running',
          (item) =>
            ({
              ...item,
              status: event.passed ? 'passed' : 'failed',
              exitCode: event.exitCode,
              outputTail: event.outputTail,
            }) as typeof item,
        );
      });
    }
    case 'retry': {
      const ref: Ref = { kind: 'task', taskId: event.taskId, lane: 'developer' };
      return updateLane(view, ref, (lane) =>
        addItem(lane, {
          kind: 'retry',
          id: `retry-${event.attempt}`,
          attempt: event.attempt,
          reason: event.reason,
        }),
      );
    }
    case 'usage':
      return onUsage(view, event);
    case 'checkpoint_created': {
      const named = { id: event.checkpointId, label: event.label };
      const known = view.checkpoints.some((c) => c.id === named.id);
      // A checkpoint listed in the saved run first has no name until its event comes.
      return {
        ...view,
        checkpoints: known
          ? view.checkpoints.map((c) => (c.id === named.id ? named : c))
          : [...view.checkpoints, named],
      };
    }
    case 'run_finished': {
      // A hint only: the saved run settles everything. It keeps a lane from showing
      // "running" if the saved run is late.
      const ref = view.current;
      if (!ref) return view;
      const status = event.status === 'completed' ? 'done' : 'stopped';
      return {
        ...updateLane(view, ref, (l) => endLane(l, now, status)),
        current: undefined,
      };
    }
    case 'provider_waiting':
      return { ...view, pause: event.message };
    case 'warning':
      return view.warnings.some((w) => w.message === event.message)
        ? view
        : {
            ...view,
            warnings: [...view.warnings, { kind: 'other', message: event.message }],
          };
    case 'error':
      return {
        ...view,
        notice: {
          level: 'error',
          text: event.userMessage,
          ...(event.fix && { fix: event.fix }),
        },
      };
    case 'gate_waiting':
      return view.pending?.gateId === event.gateId
        ? view
        : {
            ...view,
            pending: {
              gateId: event.gateId,
              kind: event.kind === 'retries_exhausted' ? 'task_failed' : event.kind,
              message: event.message,
            },
          };
    default:
      return applyConversation(view, event, activeRef(view));
  }
}
