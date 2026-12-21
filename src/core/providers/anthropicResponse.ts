/** Collects the Messages API's streaming events into Karigar events. */
import * as z from 'zod';
import {
  AuthError,
  ContextLengthError,
  ProviderError,
  RateLimitError,
  StreamError,
  type KarigarError,
  type Redact,
} from '../errors';
import type { StopReason, StreamEvent, ToolCall } from '../types';
import type { SSEEvent } from './sse';

// Unusable token counts must not break the reply; they are estimated instead.
const usageSchema = z
  .object({
    input_tokens: z.number().nullish(),
    output_tokens: z.number().nullish(),
    cache_creation_input_tokens: z.number().nullish(),
    cache_read_input_tokens: z.number().nullish(),
  })
  .nullish()
  .catch(undefined);

const text = z.string().nullish();
const index = z.number();

// Event types not listed here (ping, future ones) are ignored, as the docs ask.
const eventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('message_start'),
    message: z.object({ usage: usageSchema }),
  }),
  z.object({
    type: z.literal('content_block_start'),
    index,
    content_block: z.object({
      type: z.string(),
      text,
      id: text,
      name: text,
      thinking: text,
      signature: text,
      data: text,
    }),
  }),
  z.object({
    type: z.literal('content_block_delta'),
    index,
    delta: z.object({
      type: z.string(),
      text,
      partial_json: text,
      thinking: text,
      signature: text,
    }),
  }),
  z.object({ type: z.literal('content_block_stop'), index }),
  z.object({
    type: z.literal('message_delta'),
    delta: z.object({ stop_reason: text }),
    usage: usageSchema,
  }),
  z.object({ type: z.literal('message_stop') }),
  z.object({
    type: z.literal('error'),
    error: z.object({ type: z.string(), message: text }),
  }),
]);

type Event = z.infer<typeof eventSchema>;
type Of<T extends Event['type']> = Extract<Event, { type: T }>;

const KNOWN = new Set<unknown>(eventSchema.options.map((o) => o.shape.type.value));

function parseEvent(data: string): Event | undefined {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    throw new StreamError();
  }
  const type = (value as { type?: unknown } | null)?.type;
  if (typeof type === 'string' && !KNOWN.has(type)) return undefined;
  const parsed = eventSchema.safeParse(value);
  if (!parsed.success) throw new StreamError();
  return parsed.data;
}

// Error types sent inside a stream, as the HTTP status they stand for.
const STATUS: Record<string, number> = {
  invalid_request_error: 400,
  authentication_error: 401,
  billing_error: 402,
  permission_error: 403,
  not_found_error: 404,
  request_too_large: 413,
  rate_limit_error: 429,
  api_error: 500,
  timeout_error: 504,
  overloaded_error: 529,
};

function streamFailure(error: Of<'error'>['error'], redact: Redact): KarigarError {
  const details = redact(JSON.stringify(error)).slice(0, 2000);
  const status = STATUS[error.type];
  if (
    /prompt is too long|exceeds? context limit|context[ _-]?(length|window)/i.test(
      error.message ?? '',
    )
  ) {
    return new ContextLengthError();
  }
  if (status === 401 || status === 403) return new AuthError();
  if (status === 429) return new RateLimitError();
  if (status) return new ProviderError(status, details, redact);
  return new StreamError({ cause: new Error(details) });
}

const STOP_REASONS: Record<string, StopReason> = {
  end_turn: 'end',
  stop_sequence: 'end',
  tool_use: 'tool_use',
  max_tokens: 'max_tokens',
  model_context_window_exceeded: 'max_tokens',
};

interface Block {
  type: string;
  id: string;
  name: string;
  /** Text, thinking or tool-input JSON, depending on the type. */
  body: string;
  signature: string;
  data: string;
}

/** `call` is missing when the input was not complete JSON. */
interface PendingCall {
  call?: ToolCall;
}

export class MessageAssembler {
  private readonly blocks = new Map<number, Block>();
  /** Finished tool calls, held until we know the reply was not cut or refused. */
  private held: PendingCall[] = [];
  private input?: number;
  private cached = 0;
  private written = 0;
  private output?: number;
  private outputChars = 0;
  private stopReason?: string;
  /** True once the reply is complete; nothing after it matters. */
  stopped = false;

  constructor(private readonly redact: Redact) {}

  *add({ data }: SSEEvent): Generator<StreamEvent> {
    const event = parseEvent(data);
    switch (event?.type) {
      case 'error':
        throw streamFailure(event.error, this.redact);
      case 'message_start':
        this.count(event.message.usage);
        break;
      case 'content_block_start':
        yield* this.open(event);
        break;
      case 'content_block_delta':
        yield* this.grow(event);
        break;
      case 'content_block_stop':
        yield* this.close(event.index);
        break;
      case 'message_delta':
        this.count(event.usage);
        this.stopReason = event.delta.stop_reason ?? this.stopReason;
        break;
      case 'message_stop':
        this.stopped = true;
    }
  }

  /** The closing events. `inputChars` is used to estimate missing token counts. */
  *finish(inputChars: number): Generator<StreamEvent> {
    if (!this.stopped || this.blocks.size) throw new StreamError();
    if (this.stopReason !== 'refusal') yield* this.release();
    const known = this.input !== undefined && this.output !== undefined;
    yield {
      type: 'usage',
      in: this.input ?? Math.ceil(inputChars / 4),
      out: this.output ?? Math.ceil(this.outputChars / 4),
      ...(this.cached && { cached: this.cached }),
      ...(!known && { estimated: true }),
    };
    yield { type: 'done', stopReason: STOP_REASONS[this.stopReason ?? ''] ?? 'other' };
  }

  /** Counts are running totals, so the newest value replaces the old one. */
  private count(usage: z.infer<typeof usageSchema>): void {
    if (!usage) return;
    if (typeof usage.input_tokens === 'number') {
      this.cached = usage.cache_read_input_tokens ?? this.cached;
      this.written = usage.cache_creation_input_tokens ?? this.written;
      this.input = usage.input_tokens + this.cached + this.written;
    }
    this.output = usage.output_tokens ?? this.output;
  }

  private *open(event: Of<'content_block_start'>): Generator<StreamEvent> {
    const start = event.content_block;
    this.blocks.set(event.index, {
      type: start.type,
      id: start.id ?? '',
      name: start.name ?? '',
      body: '',
      signature: start.signature ?? '',
      data: start.data ?? '',
    });
    yield* this.say(event.index, start.text || start.thinking);
  }

  private *grow({ index, delta }: Of<'content_block_delta'>): Generator<StreamEvent> {
    const block = this.blocks.get(index);
    if (!block) throw new StreamError();
    if (delta.type === 'signature_delta') block.signature += delta.signature ?? '';
    else if (delta.type === 'input_json_delta') {
      block.body += delta.partial_json ?? '';
      this.outputChars += delta.partial_json?.length ?? 0;
    } else yield* this.say(index, delta.text || delta.thinking);
  }

  private *say(index: number, piece: string | null | undefined): Generator<StreamEvent> {
    const block = this.blocks.get(index);
    if (!block || !piece) return;
    block.body += piece;
    this.outputChars += piece.length;
    if (block.type === 'thinking') yield { type: 'reasoning_delta', text: piece };
    if (block.type === 'text') {
      // More content after a tool call proves the call was finished.
      yield* this.release();
      yield { type: 'text_delta', text: piece };
    }
  }

  private *close(index: number): Generator<StreamEvent> {
    const block = this.blocks.get(index);
    if (!block) throw new StreamError();
    this.blocks.delete(index);
    const { type, id, name, body, signature, data } = block;
    if (type === 'tool_use') {
      this.held.push(toCall(id, name, body));
    } else if (type === 'thinking' || type === 'redacted_thinking') {
      // Thinking must be replayed in its original place among the tool calls.
      yield* this.release();
      const providerData =
        type === 'thinking' ? { type, thinking: body, signature } : { type, data };
      yield { type: 'reasoning_done', text: body, providerData };
    }
  }

  private *release(): Generator<StreamEvent> {
    const held = this.held;
    this.held = [];
    for (const { call } of held) {
      if (call) yield { type: 'tool_call', ...call };
      // A call cut off by the length limit is dropped; otherwise the stream is bad.
      else if (STOP_REASONS[this.stopReason ?? ''] !== 'max_tokens') {
        throw new StreamError();
      }
    }
  }
}

function toCall(id: string, name: string, json: string): PendingCall {
  if (!id || !name) throw new StreamError();
  try {
    return { call: { id, name, input: json.trim() ? JSON.parse(json) : {} } };
  } catch {
    return {};
  }
}
