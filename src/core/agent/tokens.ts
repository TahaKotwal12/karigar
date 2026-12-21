/**
 * Guesses how many tokens text takes (a token is the model's unit of reading,
 * about four English letters) and learns from what the provider reports.
 */
import type { ChatRequest } from '../providers/types';
import type { Block, Usage } from '../types';

const MESSAGE_OVERHEAD = 4;
/** Providers charge by the picture's size; this is about a large screenshot. */
const IMAGE_TOKENS = 1600;
/** One strange report must not distort every later guess. */
const MIN_RATIO = 0.5;
const MAX_RATIO = 3;
/** How much each new report counts. */
const WEIGHT = 0.3;

export function estimateTokens(text: string): number {
  // Other alphabets and symbols take far more than a quarter token each.
  const wide = text.replace(/[\x00-\x7f]+/g, '').length;
  return Math.ceil((text.length - wide) / 4) + wide;
}

function blockText(block: Block): string {
  switch (block.type) {
    case 'text':
    case 'reasoning':
      return block.text;
    case 'tool_use':
      return `${block.name} ${JSON.stringify(block.input) ?? ''}`;
    case 'tool_result':
      return block.content;
    case 'image':
      return '';
  }
}

export function estimateRequest(request: ChatRequest): number {
  let total = estimateTokens(request.system ?? '');
  if (request.tools) total += estimateTokens(JSON.stringify(request.tools));
  for (const message of request.messages) {
    total += MESSAGE_OVERHEAD;
    for (const block of message.content) {
      total += block.type === 'image' ? IMAGE_TOKENS : estimateTokens(blockText(block));
    }
  }
  return total;
}

export class TokenCalibrator {
  private ratio = 1;

  /** `estimated` is the uncorrected guess for the request that was sent. */
  observe(estimated: number, usage: Usage): void {
    if (usage.estimated || usage.in <= 0 || estimated <= 0) return;
    const seen = Math.min(MAX_RATIO, Math.max(MIN_RATIO, usage.in / estimated));
    this.ratio += (seen - this.ratio) * WEIGHT;
  }

  apply(estimated: number): number {
    return Math.ceil(estimated * this.ratio);
  }
}
