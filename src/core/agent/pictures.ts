/** What the conversation does with pictures after they are attached. */
import {
  ContentBlockedError,
  ContextLengthError,
  KarigarError,
  ProviderError,
} from '../errors';
import { isSavedPictureNote, savedPictureNote } from '../images';
import type { Block, Message } from '../types';
import { dropSigned } from './shrink';

/** Pictures are big: more than this in one request can be refused. */
const MAX_PICTURES_SENT = 8;
/** What servers answer when they cannot take what was sent (some local ones say 500). */
const REFUSALS = [400, 404, 413, 415, 422, 500];

export const PICTURES_LEFT_OUT =
  'I left the pictures out of this chat. If the model cannot see pictures, pick one that can, start a new chat and attach them again.';

const count = (messages: readonly Message[]) =>
  messages.flatMap((m) => m.content).filter((b) => b.type === 'image').length;

/** Turns the oldest pictures into their names until at most `keep` are left. */
function leaveOut(messages: readonly Message[], keep: number): Message[] {
  let extra = count(messages) - keep;
  const edited = messages.map((message) => ({
    ...message,
    content: message.content.map((block): Block => {
      if (block.type !== 'image' || extra <= 0) return block;
      extra -= 1;
      return { type: 'text', text: savedPictureNote(block.name) };
    }),
  }));
  // Earlier history changed, so the provider would reject older signed thinking.
  return dropSigned(edited);
}

/** The history to send from now on, or undefined when nothing has to change. */
export function trimPictures(messages: readonly Message[]): Message[] | undefined {
  if (count(messages) <= MAX_PICTURES_SENT) return undefined;
  return leaveOut(messages, MAX_PICTURES_SENT);
}

/** A new picture is one the model has not yet answered. */
function unanswered(messages: readonly Message[]): boolean {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i] as Message;
    if (message.role === 'assistant') return false;
    if (message.content.some((b) => b.type === 'image')) return true;
  }
  return false;
}

/** Pictures can be the reason these fail on every later message too. */
const grows = (error: unknown) =>
  error instanceof ContextLengthError ||
  error instanceof ContentBlockedError ||
  (error instanceof ProviderError && error.status === 413);

/** After a failure that pictures may cause: the history without them, and the words. */
export function withoutRefused(
  error: unknown,
  messages: readonly Message[],
): { messages: Message[]; userMessage: string } | undefined {
  if (!count(messages) || !(error instanceof KarigarError)) return undefined;
  const refused = error instanceof ProviderError && REFUSALS.includes(error.status);
  if (!grows(error) && !(refused && unanswered(messages))) return undefined;
  return {
    messages: leaveOut(messages, 0),
    userMessage: `${error.userMessage} ${PICTURES_LEFT_OUT}`,
  };
}

/** A reloaded chat has names where pictures were: its old signatures no longer fit. */
export function resumed(messages: Message[]): Message[] {
  const changed = messages.some((m) =>
    m.content.some((b) => b.type === 'text' && isSavedPictureNote(b.text)),
  );
  return changed ? dropSigned(messages) : messages;
}
