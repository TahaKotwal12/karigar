/**
 * What may be hidden before it reaches the screen. Messages are cleaned value by
 * value. An approval card is different: the person must see exactly what will happen,
 * so only their own saved keys are masked there, never text that merely looks secret.
 */
import { redactValue } from '../core/redactValue';
import type { Redact } from '../core/errors';
import type { ApprovalCard } from '../core/types';
import type { PipelineToWebview } from '../../webview/src/pipelineProtocol';

export function maskKeys(text: string, keys: readonly string[]): string {
  return keys
    .filter((key) => key.length >= 6)
    .reduce((out, key) => out.replaceAll(key, '[your saved key]'), text);
}

/** `editable` stays as it is: what the person approves there is what gets written. */
export function viewCard(card: ApprovalCard, hide: Redact, mask: Redact): ApprovalCard {
  const exact = (text?: string) => (text === undefined ? text : mask(text));
  return {
    ...card,
    path: exact(card.path),
    command: exact(card.command),
    diff: exact(card.diff),
    reason: card.reason === undefined ? undefined : hide(card.reason),
    ...(card.impact && {
      impact: {
        ...card.impact,
        items: card.impact.items.map((item) => ({
          ...item,
          at: mask(item.at),
          places: item.places.map((place) => mask(place)),
        })),
      },
    }),
  };
}

export function viewMessage(
  message: PipelineToWebview,
  hide: Redact,
  mask: Redact,
): unknown {
  if (message.type === 'pipeline_event' && message.event.type === 'approval_requested') {
    const { approval } = message.event as unknown as { approval: ApprovalCard };
    const card = viewCard(approval, hide, mask);
    return { ...message, event: { type: 'approval_requested', approval: card } };
  }
  return redactValue(message, hide);
}
