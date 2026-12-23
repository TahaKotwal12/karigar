/** Reads streamGenerateContent chunks and Gemini's error shapes. */
import * as z from 'zod';
import {
  AuthError,
  ContentBlockedError,
  ContextLengthError,
  ProviderError,
  RateLimitError,
  StreamError,
  type KarigarError,
  type Redact,
} from '../errors';
import { newId } from '../ids';
import type { StopReason, StreamEvent } from '../types';
import { isDailyLimit } from './retry';
import type { SSEEvent } from './sse';

const text = z.string().nullish();
const count = z.number().nullish();

const partSchema = z.object({
  text,
  thought: z.boolean().nullish(),
  thoughtSignature: text,
  functionCall: z
    .object({ id: text, name: z.string().min(1), args: z.unknown().optional() })
    .nullish(),
});

const chunkSchema = z.object({
  error: z.object({ code: z.unknown().optional(), message: text }).nullish(),
  promptFeedback: z.object({ blockReason: text }).nullish(),
  candidates: z
    .array(
      z.object({
        index: count,
        content: z.object({ parts: z.array(partSchema).nullish() }).nullish(),
        finishReason: text,
      }),
    )
    .nullish(),
  // Unusable token counts must not break the reply; they are estimated instead.
  usageMetadata: z
    .object({
      promptTokenCount: z.number(),
      candidatesTokenCount: count,
      thoughtsTokenCount: count,
      toolUsePromptTokenCount: count,
      cachedContentTokenCount: count,
    })
    .nullish()
    .catch(undefined),
});

type Part = z.infer<typeof partSchema>;

const BLOCKED = new Set([
  'SAFETY',
  'RECITATION',
  'LANGUAGE',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'IMAGE_SAFETY',
  'IMAGE_PROHIBITED_CONTENT',
  'IMAGE_RECITATION',
]);

const TOO_LONG = /token count.*exceeds|context[ _-]?(length|window)/i;

function byStatus(status: number, details: string, redact: Redact): KarigarError {
  if (/API_KEY_INVALID|API key not valid/i.test(details)) return new AuthError();
  if (TOO_LONG.test(details)) return new ContextLengthError();
  if (status === 401 || status === 403) return new AuthError();
  if (status === 429) return new RateLimitError({ daily: isDailyLimit(details) });
  return new ProviderError(status, redact(details).slice(0, 2000), redact);
}

/**
 * For HTTP failures the shared rules do not cover. These body shapes are not in
 * the docs read on 2026-12-08, so they are matched loosely.
 */
export function geminiHttpError(status: number, body: string): KarigarError | undefined {
  if (status === 429) {
    const delay = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(body)?.[1];
    if (!delay) return undefined;
    const daily = /"quotaId"\s*:\s*"[^"]*PerDay/.test(body);
    return new RateLimitError({ retryAfterMs: Math.ceil(Number(delay) * 1000), daily });
  }
  if (status !== 400) return undefined;
  if (/API_KEY_INVALID|API key not valid/i.test(body)) return new AuthError();
  return TOO_LONG.test(body) ? new ContextLengthError() : undefined;
}

export class CandidateAssembler {
  private thoughts = '';
  private outputChars = 0;
  private calls = 0;
  private finishReason?: string;
  private usage?: { in: number; out: number; cached?: number };

  constructor(private readonly redact: Redact) {}

  *add({ data }: SSEEvent): Generator<StreamEvent> {
    let value: unknown;
    try {
      value = JSON.parse(data);
    } catch {
      throw new StreamError();
    }
    const parsed = chunkSchema.safeParse(value);
    if (!parsed.success) throw new StreamError();
    const { error, promptFeedback, candidates, usageMetadata } = parsed.data;
    if (error) {
      const status = Number(error.code);
      const details = JSON.stringify(error);
      if (status >= 400 && status < 600) throw byStatus(status, details, this.redact);
      throw new StreamError({ cause: new Error(this.redact(details).slice(0, 2000)) });
    }
    if (promptFeedback?.blockReason) {
      throw new ContentBlockedError(promptFeedback.blockReason);
    }
    if (usageMetadata) this.count(usageMetadata);
    const candidate = candidates?.find((c) => !c.index);
    for (const part of candidate?.content?.parts ?? []) yield* this.read(part);
    if (candidate?.finishReason) this.end(candidate.finishReason);
  }

  /** The closing events. `inputChars` is used to estimate missing token counts. */
  *finish(inputChars: number): Generator<StreamEvent> {
    // There is no end marker, so a finish reason is the proof of completeness.
    if (!this.finishReason) throw new StreamError();
    yield* this.flushThoughts();
    yield {
      type: 'usage',
      ...(this.usage ?? {
        in: Math.ceil(inputChars / 4),
        out: Math.ceil(this.outputChars / 4),
        estimated: true,
      }),
    };
    yield { type: 'done', stopReason: this.stopReason() };
  }

  private stopReason(): StopReason {
    if (this.finishReason === 'MAX_TOKENS') return 'max_tokens';
    if (this.finishReason !== 'STOP') return 'other';
    return this.calls ? 'tool_use' : 'end';
  }

  private end(reason: string): void {
    if (BLOCKED.has(reason)) throw new ContentBlockedError(reason);
    // A garbled call is usually fine on a second try.
    if (reason === 'MALFORMED_FUNCTION_CALL' || reason === 'MALFORMED_RESPONSE') {
      throw new StreamError();
    }
    if (reason === 'MISSING_THOUGHT_SIGNATURE') {
      throw new ProviderError(400, reason, this.redact);
    }
    this.finishReason = reason;
  }

  private count(usage: NonNullable<z.infer<typeof chunkSchema>['usageMetadata']>) {
    const cached = usage.cachedContentTokenCount;
    this.usage = {
      in: usage.promptTokenCount + (usage.toolUsePromptTokenCount ?? 0),
      // Thinking is billed as output.
      out: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
      ...(cached && { cached }),
    };
  }

  private *read(part: Part): Generator<StreamEvent> {
    const { functionCall, thought, thoughtSignature } = part;
    const said = part.text ?? '';
    this.outputChars += said.length;
    const providerData = thoughtSignature ? { thoughtSignature } : undefined;

    if (thought && !functionCall) {
      this.thoughts += said;
      if (said) yield { type: 'reasoning_delta', text: said };
      if (providerData) {
        yield* this.flushThoughts({ ...providerData, thought: true });
      }
      return;
    }
    yield* this.flushThoughts();
    if (functionCall) {
      const { id, name } = functionCall;
      const args = functionCall.args ?? {};
      this.calls++;
      this.outputChars += JSON.stringify(args).length;
      yield {
        type: 'tool_call',
        id: id || `call_${newId()}`,
        name,
        input: args,
        ...(providerData && { providerData }),
      };
      return;
    }
    if (said) yield { type: 'text_delta', text: said };
    // A signature on a text part is kept as its own empty block, in place.
    if (providerData) yield { type: 'reasoning_done', text: '', providerData };
  }

  private *flushThoughts(providerData?: object): Generator<StreamEvent> {
    if (!this.thoughts && !providerData) return;
    const text = this.thoughts;
    this.thoughts = '';
    yield { type: 'reasoning_done', text, ...(providerData && { providerData }) };
  }
}
