/**
 * Builds the request for the next turn so that it fits the model: first cap
 * oversized tool results, then trim old ones, and only then summarise.
 */
import type { RetryOptions } from '../providers/retry';
import type { ChatRequest } from '../providers/types';
import type { Message, ModelCaps, Usage } from '../types';
import { condense, cutPoints, openingOf, type Summarizer } from './condense';
import { shrink } from './shrink';
import { estimateRequest, TokenCalibrator } from './tokens';

const CONDENSE_SHARE = 0.75;
/** One result may take this share of the window. */
const RESULT_SHARE = 0.2;
/** The newest turns kept word for word may take this share. */
const TAIL_SHARE = 0.3;
const OLD_RESULT_CHARS = 2000;
/** Rules, or attached files, may take this share each. */
const ATTACH_SHARE = 0.15;
const TOO_BIG =
  'The rules, attached files or latest step are too big for this model, which may refuse them.';
/** The last call and its result stay whole. */
const SPARE = 2;

export function budgetFor(caps: Pick<ModelCaps, 'contextWindow' | 'maxOutput'>) {
  const { contextWindow, maxOutput } = caps;
  const answer = Math.min(maxOutput, Math.floor(contextWindow / 4));
  return {
    condenseAt: Math.floor(
      Math.min(contextWindow * CONDENSE_SHARE, contextWindow - answer),
    ),
    maxResultChars: Math.floor(contextWindow * RESULT_SHARE) * 4,
    tailTokens: Math.floor(contextWindow * TAIL_SHARE),
    /** Pass to loadRules and expandMentions. */
    maxAttachChars: Math.floor(contextWindow * ATTACH_SHARE) * 4,
  };
}

export interface ContextOptions {
  caps(model: string): ModelCaps;
  summarizer: Summarizer;
  calibrator?: TokenCalibrator;
}

export interface Built {
  request: ChatRequest;
  /** The history to keep from now on, so it stays the same next turn. */
  messages: Message[];
  condensed: boolean;
  /** Uncorrected estimate, to pass to the calibrator with the real usage. */
  estimated: number;
  summaryUsage?: Usage;
  warning?: string;
}

export class ContextManager {
  readonly calibrator: TokenCalibrator;

  constructor(private readonly options: ContextOptions) {
    this.calibrator = options.calibrator ?? new TokenCalibrator();
  }

  /** The summarising model may cost more than the main one. */
  summaryPrices(): ModelCaps {
    const { provider, model } = this.options.summarizer;
    return provider.capabilities(model);
  }

  private size(request: ChatRequest): number {
    return this.calibrator.apply(estimateRequest(request));
  }

  /** The start of the newest stretch that fits `limit` tokens. */
  private tailStart(messages: Message[], limit: number): number | undefined {
    const points = cutPoints(messages);
    // Each message is measured once: re-measuring every tail would crawl.
    const from = new Array<number>(messages.length + 1).fill(0);
    for (let i = messages.length - 1; i >= 0; i--) {
      const one = this.size({ model: '', messages: messages.slice(i, i + 1) });
      from[i] = (from[i + 1] ?? 0) + one;
    }
    // Even the newest turn may be too big: then keep just that one.
    return points.find((at) => (from[at] ?? 0) <= limit) ?? points.at(-1);
  }

  /** False when even the request alone, with no history, is over the limit. */
  private canFit(input: ChatRequest, limit: number): boolean {
    const { goal } = openingOf(input.messages[0]);
    return this.size({ ...input, messages: [{ role: 'user', content: goal }] }) < limit;
  }

  /** `force` is for when the provider has already said the request is too long. */
  async build(
    input: ChatRequest,
    signal: AbortSignal,
    force = false,
    onRetry?: RetryOptions['onRetry'],
  ): Promise<Built> {
    const budget = budgetFor(this.options.caps(input.model));
    const over = (messages: Message[]) =>
      this.size({ ...input, messages }) > budget.condenseAt;
    let messages = shrink(input.messages, budget.maxResultChars);
    if (force || over(messages)) messages = shrink(messages, OLD_RESULT_CHARS, SPARE);

    let summaryUsage: Usage | undefined;
    let warning: string | undefined;
    let condensed = false;
    // Summarising on every turn would cost money and still not make it fit.
    if (
      (force || over(messages)) &&
      this.canFit({ ...input, messages }, budget.condenseAt)
    ) {
      const half = () => this.size({ model: '', messages }) / 2;
      // After a refusal the estimate was clearly wrong, so keep less.
      const limit = force ? Math.min(budget.tailTokens, half()) : budget.tailTokens;
      const cut = this.tailStart(messages, limit);
      // Cutting at 1 would only replace the request with a longer one.
      if (cut !== undefined && cut > 1) {
        const { summarizer } = this.options;
        const result = await condense(summarizer, messages, cut, signal, onRetry);
        ({ messages, usage: summaryUsage, warning } = result);
        condensed = true;
      }
    }
    // Last resort: cut the newest step too.
    if (over(messages) || (force && !condensed)) {
      messages = shrink(messages, OLD_RESULT_CHARS);
    }
    if (over(messages)) warning = TOO_BIG;
    const request = { ...input, messages };
    const estimated = estimateRequest(request);
    return { request, messages, condensed, estimated, summaryUsage, warning };
  }
}
