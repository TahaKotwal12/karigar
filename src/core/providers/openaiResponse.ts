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
import { newId } from '../ids';
import type { StopReason, StreamEvent, ToolCall, Usage } from '../types';
import { isDailyLimit } from './retry';
import type { SSEEvent } from './sse';

const text = z.string().nullish();

const toolDelta = z.object({
  index: z.number().nullish(),
  id: text,
  function: z.object({ name: text, arguments: z.unknown().optional() }).nullish(),
});

const chunkSchema = z.object({
  error: z
    .object({
      code: z.unknown().optional(),
      type: text,
      message: text,
      metadata: z.unknown().optional(),
    })
    .nullish(),
  choices: z
    .array(
      z.object({
        index: z.number().nullish(),
        delta: z
          .object({
            content: text,
            refusal: text,
            reasoning_content: text,
            reasoning: text,
            tool_calls: z.array(toolDelta).nullish(),
          })
          .nullish(),
        finish_reason: text,
      }),
    )
    .nullish(),
  // Unusable token counts must not break the reply; they are estimated instead.
  usage: z
    .object({
      prompt_tokens: z.number(),
      completion_tokens: z.number(),
      prompt_tokens_details: z.object({ cached_tokens: z.number().nullish() }).nullish(),
    })
    .nullish()
    .catch(undefined),
});

type Chunk = z.infer<typeof chunkSchema>;
type ToolDelta = z.infer<typeof toolDelta>;

interface PendingCall {
  index?: number | null;
  id: string;
  name: string;
  args: string;
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    throw new StreamError();
  }
}

const isCompleteJson = (value: string) => {
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
};

// Named error codes and types, as the HTTP status they stand for.
const NAMED_ERRORS: Record<string, number> = {
  invalid_api_key: 401,
  authentication_error: 401,
  permission_error: 403,
  rate_limit_exceeded: 429,
  rate_limit_error: 429,
  insufficient_quota: 402,
  invalid_request_error: 400,
  server_error: 500,
};

/** Some servers report failures inside a successful stream. */
function streamFailure(error: NonNullable<Chunk['error']>, redact: Redact): KarigarError {
  const details = JSON.stringify(error);
  const named = NAMED_ERRORS[String(error.code)] ?? NAMED_ERRORS[error.type ?? ''];
  const status = named ?? Number(error.code);
  if (/context[ _-]?(length|window)/i.test(details)) return new ContextLengthError();
  if (status === 401 || status === 403) return new AuthError();
  if (status === 429) return new RateLimitError({ daily: isDailyLimit(details) });
  if (status >= 400 && status < 600) {
    return new ProviderError(status, redact(details).slice(0, 2000), redact);
  }
  return new StreamError({ cause: new Error(redact(details).slice(0, 2000)) });
}

const STOP_REASONS: Record<string, StopReason> = {
  stop: 'end',
  tool_calls: 'tool_use',
  function_call: 'tool_use',
  length: 'max_tokens',
};

/** Collects one streamed reply: text goes out at once, the rest at the end. */
export class ReplyAssembler {
  private readonly calls: PendingCall[] = [];
  private reasoning = '';
  private outputChars = 0;
  private usage?: Usage;
  private finishReason?: string;
  private sawDone = false;

  constructor(private readonly redact: Redact) {}

  *add({ data }: SSEEvent): Generator<StreamEvent> {
    if (data === '[DONE]') {
      this.sawDone = true;
      return;
    }
    const parsed = chunkSchema.safeParse(parseJson(data));
    if (!parsed.success) throw new StreamError();
    const { error, choices, usage } = parsed.data;
    if (error) throw streamFailure(error, this.redact);
    if (usage) {
      const cached = usage.prompt_tokens_details?.cached_tokens;
      this.usage = {
        in: usage.prompt_tokens,
        out: usage.completion_tokens,
        ...(cached && { cached }),
      };
    }
    const choice = choices?.find((c) => !c.index);
    if (!choice) return;
    if (choice.finish_reason === 'error') throw new StreamError();
    this.finishReason = choice.finish_reason ?? this.finishReason;

    const delta = choice.delta;
    const thought = delta?.reasoning_content || delta?.reasoning;
    if (thought) {
      this.reasoning += thought;
      this.outputChars += thought.length;
      yield { type: 'reasoning_delta', text: thought };
    }
    const said = delta?.content || delta?.refusal;
    if (said) {
      this.outputChars += said.length;
      yield { type: 'text_delta', text: said };
    }
    for (const part of delta?.tool_calls ?? []) this.addCall(part);
  }

  /** The closing events. `inputChars` is used to estimate missing token counts. */
  *finish(inputChars: number): Generator<StreamEvent> {
    if (!this.sawDone && !this.finishReason) throw new StreamError();
    const calls = this.toolCalls();
    if (this.reasoning) yield { type: 'reasoning_done', text: this.reasoning };
    for (const call of calls) yield { type: 'tool_call', ...call };
    yield {
      type: 'usage',
      ...(this.usage ?? {
        in: Math.ceil(inputChars / 4),
        out: Math.ceil(this.outputChars / 4),
        estimated: true,
      }),
    };
    const reason = STOP_REASONS[this.finishReason ?? 'stop'] ?? 'other';
    // Some servers say "stop" even when they called a tool.
    const stopReason = reason === 'end' && calls.length ? 'tool_use' : reason;
    yield { type: 'done', stopReason };
  }

  /** Finds the call a fragment belongs to, or starts a new one. */
  private addCall(part: ToolDelta): void {
    const { index, id } = part;
    const name = part.function?.name ?? '';
    const raw = part.function?.arguments ?? '';
    const args = typeof raw === 'string' ? raw : JSON.stringify(raw);

    let call: PendingCall | undefined;
    if (index !== undefined && index !== null) {
      call = [...this.calls].reverse().find((c) => c.index === index);
      // Some servers reuse one index for parallel calls with different ids.
      if (call && id && call.id && call.id !== id) call = undefined;
    } else {
      call = this.findUnindexed(id, name);
    }
    if (!call) {
      call = { index, id: '', name: '', args: '' };
      this.calls.push(call);
    }
    call.id ||= id ?? '';
    call.name ||= name;
    call.args += args;
    this.outputChars += args.length;
  }

  /** Without an index, the id or else the name tells calls apart. */
  private findUnindexed(
    id: string | null | undefined,
    name: string,
  ): PendingCall | undefined {
    const last = this.calls.at(-1);
    if (id) {
      const known = this.calls.find((c) => c.id === id);
      // The id of a call may only show up on a later fragment.
      return known ?? (last && !last.id && !name ? last : undefined);
    }
    const isNext =
      name && last?.name && (name !== last.name || isCompleteJson(last.args));
    return isNext ? undefined : last;
  }

  private toolCalls(): ToolCall[] {
    const cutShort = this.finishReason === 'length';
    return this.calls.flatMap(({ id, name, args }) => {
      // A call cut off by the length limit cannot be run.
      if (cutShort && !isCompleteJson(args)) return [];
      if (!name) throw new StreamError();
      const input = args.trim() ? parseJson(args) : {};
      return [{ id: id || `call_${newId()}`, name, input }];
    });
  }
}
