/** Runs the tool calls of one reply, in order, and answers every one of them. */
import { AbortedError } from '../errors';
import type { ImageBlock } from '../images';
import type { ApprovalPort } from '../ports';
import { wrapToolResult } from '../safety/injection';
import type { ToolRegistry } from '../tools/registry';
import type { ControlSignal, ToolContext, ToolOutcome } from '../tools/types';
import type { AgentEvent, Block, ToolCall } from '../types';
import { abortable } from './abortable';

export interface Dispatch {
  registry: ToolRegistry;
  context: ToolContext;
  role: string;
  /** Narrows the role's tools to these names. */
  allowedTools?: readonly string[];
  signal: AbortSignal;
  emit(event: AgentEvent): void;
  /** A tool that would not stop in time; wait for it before doing anything else. */
  linger(work: Promise<unknown>): void;
  /** True when this exact call has now come too many times in a row. */
  repeated(call: ToolCall): boolean;
}

/** How long a stopped tool gets to finish, so what we report about it is true. */
const GRACE_MS = 700;

export interface Dispatched {
  /** One result per call, even for calls that never ran. */
  results: Block[];
  signal?: ControlSignal;
  /** Pictures the tools returned, to show the model after the results. */
  pictures: ImageBlock[];
  aborted: boolean;
  looping: boolean;
}

/** Lets the screen know what the user decided. */
function reporting(dispatch: Dispatch, toolUseId: string): ApprovalPort {
  const { context, signal: stopped, emit } = dispatch;
  return {
    async request(request, signal) {
      const decision = await context.approval.request(request, signal);
      // After Stop the card is gone and the run is over.
      if (stopped.aborted) return decision;
      if (decision.approved) emit({ type: 'tool_approved', toolUseId });
      else emit({ type: 'tool_denied', toolUseId, reason: decision.reason });
      return decision;
    },
  };
}

/** Announced at once, so a call stopped halfway can still be undone. */
function announcing(dispatch: Dispatch, name: string): ToolContext['checkpoints'] {
  const { context, emit } = dispatch;
  const { checkpoints } = context;
  if (!checkpoints) return undefined;
  return {
    async snapshot(label, signal) {
      const result = await checkpoints.snapshot(label, signal);
      if (result.id) {
        const checkpointId = result.id;
        emit({ type: 'checkpoint_created', checkpointId, label: `before ${name}` });
      }
      if (result.warning) emit({ type: 'warning', message: result.warning });
      return result;
    },
  };
}

const HALTED = 'Stopped by the user before it finished. It may have partly run.';
const STILL_GOING =
  'Stopped by the user, but it may still be running and may have changed files.';

/** After Stop: what really happened, if the tool ends soon enough to know. */
async function afterStop(
  dispatch: Dispatch,
  work: Promise<ToolOutcome>,
): Promise<ToolOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<ToolOutcome>((resolve) => {
    timer = setTimeout(() => {
      dispatch.linger(work.catch(() => {}));
      resolve({ ok: false, content: STILL_GOING });
    }, GRACE_MS);
  });
  const ended = work.catch(() => ({ ok: false, content: HALTED }));
  try {
    return await Promise.race([ended, late]);
  } finally {
    clearTimeout(timer);
  }
}

async function runOne(dispatch: Dispatch, call: ToolCall): Promise<ToolOutcome> {
  const { registry, context, role, signal } = dispatch;
  const full = {
    ...context,
    approval: reporting(dispatch, call.id),
    checkpoints: announcing(dispatch, call.name),
    toolUseId: call.id,
    signal,
  };
  const work = registry.execute(call.name, call.input, role, full, dispatch.allowedTools);
  try {
    return await abortable(work, signal);
  } catch (error) {
    if (!(error instanceof AbortedError)) throw error;
    return afterStop(dispatch, work);
  }
}

export async function runCalls(
  base: Dispatch,
  calls: readonly ToolCall[],
): Promise<Dispatched> {
  // Warnings already shown (a checkpoint problem) must not be shown twice.
  const warned = new Set<string>();
  const dispatch: Dispatch = {
    ...base,
    emit: (event) => {
      if (event.type === 'warning') warned.add(event.message);
      base.emit(event);
    },
  };
  const done: Dispatched = {
    results: [],
    pictures: [],
    aborted: false,
    looping: false,
  };
  let failed = false;

  const answer = (call: ToolCall, content: string, isError: boolean) => {
    dispatch.emit({ type: 'tool_result', toolUseId: call.id, content, isError });
    done.results.push({
      type: 'tool_result',
      toolUseId: call.id,
      content: wrapToolResult(call.name, content),
      isError,
    });
  };

  let refused = false;

  for (const call of calls) {
    dispatch.emit({ type: 'tool_requested', call });
    done.aborted ||= dispatch.signal.aborted;
    if (!done.aborted && !done.signal && !refused) {
      done.looping ||= dispatch.repeated(call);
    }
    if (done.aborted || done.signal || refused || done.looping) {
      let why = 'the task paused first';
      if (refused) why = 'completion was refused, so look at the failure first';
      if (done.looping) why = 'the same call came 3 times in a row';
      if (done.aborted) why = 'the user stopped the task';
      answer(call, `Not run: ${why}.`, true);
      continue;
    }
    // One call's warning must not hide another call's identical one.
    warned.clear();
    const outcome = await runOne(dispatch, call);
    done.aborted = dispatch.signal.aborted;
    if (outcome.signal?.type === 'complete' && failed) {
      // The model wrote "done" before it could see that something went wrong.
      refused = true;
      answer(call, 'Not accepted: an earlier call failed. Check it first.', true);
      continue;
    }
    // A refusal by the safety rules is told to the user as well as to the model.
    if (outcome.warning && !warned.has(outcome.warning)) {
      dispatch.emit({ type: 'warning', message: outcome.warning });
    }
    failed ||= !outcome.ok;
    done.signal = outcome.signal;
    done.pictures.push(...(outcome.pictures ?? []));
    answer(call, outcome.content, !outcome.ok);
  }
  return done;
}
