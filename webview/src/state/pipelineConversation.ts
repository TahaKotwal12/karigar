import type { KnownEvent } from './pipelineEvents';
import { addItem, changeItem, updateLane } from './pipelineLanes';
import type { PipelineView, Ref } from './pipelineTypes';

const TARGETS = ['path', 'command', 'regex', 'query', 'pattern'];
const MAX_TARGET = 200;
const MAX_RESULT = 2000;
/** One message never shows more than this many characters. */
export const MAX_MESSAGE = 50_000;

function targetOf(input: unknown): string | undefined {
  const fields = (input ?? {}) as Record<string, unknown>;
  const value = TARGETS.map((key) => fields[key]).find((v) => typeof v === 'string');
  return typeof value === 'string' ? value.slice(0, MAX_TARGET) : undefined;
}

/** Messages, tool cards and approval cards of the role that is working. */
export function applyConversation(
  view: PipelineView,
  event: KnownEvent,
  ref: Ref | undefined,
): PipelineView {
  if (!ref) return view;
  switch (event.type) {
    case 'message_start':
      return updateLane(view, ref, (lane) =>
        addItem(lane, {
          kind: 'message',
          id: event.messageId,
          role: event.role,
          text: '',
        }),
      );
    case 'text_delta':
      return updateLane(view, ref, (lane) =>
        changeItem(
          lane,
          (i) => i.kind === 'message' && i.id === event.messageId,
          (i) =>
            i.kind === 'message'
              ? { ...i, text: (i.text + event.text).slice(0, MAX_MESSAGE) }
              : i,
        ),
      );
    case 'message_discarded':
      return updateLane(view, ref, (lane) => ({
        ...lane,
        items: lane.items.filter(
          (i) => !(i.kind === 'message' && i.id === event.messageId),
        ),
      }));
    case 'tool_requested': {
      const target = targetOf(event.call.input);
      return updateLane(view, ref, (lane) =>
        addItem(lane, {
          kind: 'tool',
          // A model's call ids can repeat, so the card gets its own.
          id: `${lane.runs}:${event.call.id}:${lane.items.length}`,
          callId: event.call.id,
          name: event.call.name,
          status: 'running',
          ...(target && { target }),
        }),
      );
    }
    case 'tool_result':
      return updateLane(view, ref, (lane) =>
        changeItem(
          lane,
          (i) =>
            i.kind === 'tool' && i.callId === event.toolUseId && i.status === 'running',
          (i) =>
            i.kind === 'tool'
              ? {
                  ...i,
                  status: event.isError ? 'failed' : 'done',
                  result: event.content.slice(0, MAX_RESULT),
                }
              : i,
        ),
      );
    case 'tool_denied':
      return updateLane(view, ref, (lane) =>
        changeItem(
          lane,
          (i) =>
            i.kind === 'tool' && i.callId === event.toolUseId && i.status === 'running',
          (i) =>
            i.kind === 'tool'
              ? { ...i, status: 'failed', result: event.reason ?? 'Not allowed.' }
              : i,
        ),
      );
    case 'approval_requested':
      return updateLane(view, ref, (lane) =>
        addItem(lane, {
          kind: 'approval',
          id: event.approval.id,
          title: event.approval.title,
          status: 'pending',
          card: event.approval,
        }),
      );
    case 'approval_settled':
      return updateLane(view, ref, (lane) =>
        changeItem(
          lane,
          (i) => i.kind === 'approval' && i.id === event.id,
          (i) =>
            i.kind === 'approval'
              ? { ...i, status: event.outcome, ...(event.note && { note: event.note }) }
              : i,
        ),
      );
    default:
      return view;
  }
}
