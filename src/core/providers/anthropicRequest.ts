/** Turns Karigar's chat request into a Messages API body. */
import * as z from 'zod';
import type { Block, Message } from '../types';
import type { ChatRequest } from './types';

export interface AnthropicRequestOptions {
  /** Asks the API to cache the conversation so repeats cost less. */
  promptCaching?: boolean;
  /** Asks for a readable summary of the thinking. Older models reject this. */
  showThinking?: boolean;
}

// Only thinking that came from this API can go back to it.
const thinkingBlock = z.union([
  z.looseObject({ type: z.literal('thinking'), signature: z.string().min(1) }),
  z.looseObject({ type: z.literal('redacted_thinking'), data: z.string().min(1) }),
]);

type WireBlock = Record<string, unknown>;

// Another provider's ids may hold characters this API rejects.
const safeId = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, '_');

function wireBlock(block: Block): WireBlock[] {
  switch (block.type) {
    case 'text':
      // The API rejects empty text blocks.
      return block.text ? [{ type: 'text', text: block.text }] : [];
    case 'image': {
      const { mediaType: media_type, data } = block;
      return [{ type: 'image', source: { type: 'base64', media_type, data } }];
    }
    case 'tool_use': {
      const { name, input } = block;
      const id = safeId(block.id);
      const isObject = typeof input === 'object' && input && !Array.isArray(input);
      return [{ type: 'tool_use', id, name, input: isObject ? input : {} }];
    }
    case 'tool_result':
      return [
        {
          type: 'tool_result',
          tool_use_id: safeId(block.toolUseId),
          // An error result may not be empty.
          content: block.content || (block.isError ? 'Error' : ''),
          is_error: block.isError,
        },
      ];
    case 'reasoning': {
      // Sent back exactly as received: the signature covers the content.
      const known = thinkingBlock.safeParse(block.providerData);
      return known.success ? [block.providerData as WireBlock] : [];
    }
  }
}

/** Merges same-role neighbours so tool results can lead the reply to a tool call. */
function wireMessages(messages: Message[]) {
  const merged: { role: Message['role']; content: WireBlock[] }[] = [];
  for (const { role, content } of messages) {
    const blocks = content.flatMap(wireBlock);
    if (!blocks.length) continue;
    const last = merged.at(-1);
    if (last?.role === role) last.content.push(...blocks);
    else merged.push({ role, content: blocks });
  }
  const isResult = (b: WireBlock) => b.type === 'tool_result';
  return merged.map(({ role, content }) => ({
    role,
    content:
      role === 'user'
        ? [...content.filter(isResult), ...content.filter((b) => !isResult(b))]
        : content,
  }));
}

/**
 * `temperature` is deliberately left out: API version 2026-10-21 rejects it.
 * `maxTokens` is required by the API.
 */
export function buildMessagesBody(
  request: ChatRequest,
  maxTokens: number,
  options: AnthropicRequestOptions,
) {
  const { model, system, messages, tools } = request;
  return {
    model,
    max_tokens: maxTokens,
    stream: true,
    ...(system && { system }),
    messages: wireMessages(messages),
    ...(tools?.length && {
      tools: tools.map(({ name, description, inputSchema }) => ({
        name,
        description,
        input_schema: inputSchema,
      })),
    }),
    ...(options.promptCaching && { cache_control: { type: 'ephemeral' } }),
    ...(options.showThinking && {
      thinking: { type: 'adaptive', display: 'summarized' },
    }),
  };
}
