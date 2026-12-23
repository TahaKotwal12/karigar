/**
 * One request to the model and its whole reply. A reply cut off halfway is thrown
 * away and asked for again; nothing in it has run yet.
 */
import {
  AbortedError,
  KarigarError,
  ProviderError,
  RateLimitError,
  ReplyTooLongError,
  waitInWords,
} from '../errors';
import { sleep, type RetryOptions } from '../providers/retry';
import type { ChatRequest, LLMProvider } from '../providers/types';
import type { ToolCallStrategy } from '../toolcalls/types';
import type {
  AgentEvent,
  Message,
  ModelCaps,
  StreamEvent,
  ToolSpec,
  Usage,
} from '../types';
import { abortableStream } from './abortable';
import type { Built, ContextManager } from './context';
import { streamWithRecovery } from './recovery';
import { Reply } from './reply';
import { estimateTokens } from './tokens';

const MAX_RETRIES = 2;
/**
 * Past this a reply is running away. Twice what the biggest write_file call may
 * hold, so no real answer gets near it.
 */
const MAX_REPLY_CHARS = 4_000_000;
const DELAY_MS = 1000;
const LONGEST_DELAY_MS = 30_000;
const CUT_OFF = 'The reply was cut off. Asking the model again.';

/** A shorter pause needs no words. */
const WORTH_SAYING_MS = 3000;

type OnRetry = NonNullable<RetryOptions['onRetry']>;

/** A long silence looks like a crash, so the person is told what is being waited for. */
export function tellWait(emit: (event: AgentEvent) => void): OnRetry {
  return ({ delayMs, error }) => {
    if (delayMs < WORTH_SAYING_MS) return;
    const time = waitInWords(delayMs);
    const message =
      error instanceof RateLimitError
        ? `The provider's request limit was reached. Waiting ${time}, then carrying on by itself.`
        : `The provider did not answer properly. Trying again in ${time}.`;
    emit({ type: 'provider_waiting', message });
  };
}

export interface Turn {
  provider: LLMProvider;
  context: ContextManager;
  strategy: ToolCallStrategy;
  tools: readonly ToolSpec[];
  input: ChatRequest;
  signal: AbortSignal;
  retryDelayMs?: number;
  emit(event: AgentEvent): void;
  /** The history to keep from now on. */
  keep(messages: Message[]): void;
  /** `prices` is given when another model than the main one did the work. */
  count(usage: Usage, prices?: ModelCaps, summary?: true): void;
  overBudget(): boolean;
}

interface Attempt {
  reply: Reply;
  built?: Built;
  /** Set once any part of a reply has arrived. */
  started: boolean;
  counted: boolean;
  /** What the model really wrote, including text the XML parser holds back. */
  generated: string;
}

async function* watch(events: AsyncIterable<StreamEvent>, attempt: Attempt) {
  for await (const event of events) {
    attempt.started ||= event.type !== 'usage' && event.type !== 'done';
    if (event.type === 'text_delta' || event.type === 'reasoning_delta') {
      attempt.generated += event.text;
    } else if (event.type === 'tool_call') {
      attempt.generated += event.name + JSON.stringify(event.input);
    }
    if (attempt.generated.length > MAX_REPLY_CHARS) throw new ReplyTooLongError();
    yield event;
  }
}

function events(turn: Turn, attempt: Attempt) {
  const { provider, context, strategy, tools, input, signal } = turn;
  const onRetry = tellWait((event) => {
    if (!signal.aborted) turn.emit(event);
  });
  // An abandoned request may wake up late: it must change and send nothing.
  const stillWanted = () => {
    if (signal.aborted) throw new AbortedError();
  };
  const onBuilt = (built: Built) => {
    stillWanted();
    attempt.built = built;
    turn.keep(built.messages);
    if (built.warning) turn.emit({ type: 'warning', message: built.warning });
    if (built.summaryUsage) {
      turn.count(built.summaryUsage, context.summaryPrices(), true);
    }
  };
  const send = (request: ChatRequest) => {
    stillWanted();
    const stream = provider.stream(strategy.prepare(request, tools), signal, { onRetry });
    return strategy.read(watch(stream, attempt), tools);
  };
  return streamWithRecovery(context, input, send, onBuilt, signal, onRetry);
}

/** A provider that reports no usage still costs something. */
function countGuess(turn: Turn, { built, generated, started, counted }: Attempt): void {
  if (counted || !built || !started) return;
  turn.count({
    in: turn.context.calibrator.apply(built.estimated),
    out: estimateTokens(generated),
    estimated: true,
  });
}

async function collect(turn: Turn, attempt: Attempt): Promise<void> {
  try {
    for await (const event of abortableStream(events(turn, attempt), turn.signal)) {
      if (event.type !== 'usage') {
        attempt.reply.add(event);
        continue;
      }
      const { in: sent, out, cached, estimated } = event;
      const usage = { in: sent, out, cached, estimated };
      if (attempt.built) turn.context.calibrator.observe(attempt.built.estimated, usage);
      attempt.counted = true;
      turn.count(usage);
    }
  } finally {
    countGuess(turn, attempt);
  }
}

/** How long to wait before asking again, or undefined to give up. */
function delayFor(error: unknown, turn: Turn, attempt: Attempt): number | undefined {
  // Before any output the provider has already retried by itself.
  if (!(error instanceof KarigarError) || !error.retryable || !attempt.started) {
    return undefined;
  }
  const asked =
    error instanceof RateLimitError || error instanceof ProviderError
      ? error.retryAfterMs
      : undefined;
  // Never at once, even when the provider says "0 seconds".
  const delay = Math.max(asked ?? 0, turn.retryDelayMs ?? DELAY_MS);
  return delay > LONGEST_DELAY_MS ? undefined : delay;
}

export async function askModel(
  turn: Turn,
  /** Gets the words of a reply that broke off and will not be asked for again. */
  broken: (reply: Reply) => void,
): Promise<Reply | 'over_budget'> {
  for (let tries = 0; ; tries++) {
    const reply = new Reply((event) => turn.emit(event));
    const attempt: Attempt = { reply, started: false, counted: false, generated: '' };
    try {
      await collect(turn, attempt);
      return reply;
    } catch (error) {
      const delay = tries < MAX_RETRIES ? delayFor(error, turn, attempt) : undefined;
      if (delay === undefined) {
        // A runaway reply is not kept: it would be sent back with every later message.
        if (!(error instanceof ReplyTooLongError)) broken(reply);
        throw error;
      }
      // The failed try was paid for too.
      if (turn.overBudget()) {
        broken(reply);
        return 'over_budget';
      }
      const { messageId } = reply;
      if (messageId) turn.emit({ type: 'message_discarded', messageId });
      turn.emit({ type: 'warning', message: CUT_OFF });
      if (error instanceof KarigarError) {
        tellWait((event) => turn.emit(event))({
          attempt: tries + 1,
          delayMs: delay,
          error,
        });
      }
      // The history may have been summarised on the way: do not do that twice.
      const messages = attempt.built?.messages ?? turn.input.messages;
      turn.input = { ...turn.input, messages };
      await sleep(delay, turn.signal).catch((stopped: unknown) => {
        broken(reply);
        throw stopped;
      });
    }
  }
}
