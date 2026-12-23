/** When the model says "too long", shorten the conversation and try once more. */
import { ContextLengthError } from '../errors';
import type { ChatRequest } from '../providers/types';
import type { RetryOptions } from '../providers/retry';
import type { Built, ContextManager } from './context';

export async function* streamWithRecovery<E>(
  context: ContextManager,
  input: ChatRequest,
  send: (request: ChatRequest) => AsyncIterable<E>,
  /** Called before each attempt: keep its history and count its summary cost. */
  onBuilt: (built: Built) => void,
  signal: AbortSignal,
  onRetry?: RetryOptions['onRetry'],
): AsyncGenerator<E> {
  const first = await context.build(input, signal, false, onRetry);
  onBuilt(first);
  let started = false;
  try {
    for await (const event of send(first.request)) {
      // A token count is not part of the reply.
      started ||= (event as { type?: unknown }).type !== 'usage';
      yield event;
    }
    return;
  } catch (error) {
    // Part of a reply cannot be taken back, so only an unstarted one is retried.
    if (!(error instanceof ContextLengthError) || started) throw error;
    const second = await context.build(
      { ...input, messages: first.messages },
      signal,
      true,
      onRetry,
    );
    onBuilt(second);
    const shorter =
      JSON.stringify(second.messages).length < JSON.stringify(first.messages).length;
    if (!shorter) throw error;
    yield* send(second.request);
  }
}
