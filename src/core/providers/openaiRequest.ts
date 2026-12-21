import type { Block, Message } from '../types';
import type { ChatRequest } from './types';

export interface RequestOptions {
  /** Ask for token counts with `stream_options.include_usage`. */
  streamUsage?: boolean;
  /** OpenAI deprecated `max_tokens`; most compatible servers still use it. */
  maxTokensField?: 'max_tokens' | 'max_completion_tokens';
  /** Send earlier reasoning back as `reasoning_content` (DeepSeek requires it). */
  echoReasoning?: boolean;
}

type Of<T extends Block['type']> = Extract<Block, { type: T }>;

const pick = <T extends Block['type']>(message: Message, type: T): Of<T>[] =>
  message.content.filter((block): block is Of<T> => block.type === type);

const joined = (blocks: { text: string }[]) => blocks.map((b) => b.text).join('');

function assistantMessage(message: Message, options: RequestOptions): object {
  const text = joined(pick(message, 'text'));
  const reasoning = joined(pick(message, 'reasoning'));
  const toolCalls = pick(message, 'tool_use').map((use) => ({
    id: use.id,
    type: 'function',
    function: { name: use.name, arguments: JSON.stringify(use.input ?? {}) },
  }));
  return {
    role: 'assistant',
    content: text || (toolCalls.length ? null : ''),
    ...(toolCalls.length && { tool_calls: toolCalls }),
    ...(options.echoReasoning && reasoning && { reasoning_content: reasoning }),
  };
}

/** Tool results are separate messages and must follow the call they answer. */
function userMessages(message: Message): object[] {
  const results = pick(message, 'tool_result').map((result) => ({
    role: 'tool',
    tool_call_id: result.toolUseId,
    content: result.content,
  }));
  const text = joined(pick(message, 'text'));
  const pictures = pick(message, 'image');
  if (!pictures.length) {
    return text || !results.length
      ? [...results, { role: 'user', content: text }]
      : results;
  }
  // Only a message with pictures uses the list form: some servers know just strings.
  const parts = pictures.map(({ mediaType, data }) => ({
    type: 'image_url',
    image_url: { url: `data:${mediaType};base64,${data}` },
  }));
  const words = text ? [{ type: 'text', text }] : [];
  return [...results, { role: 'user', content: [...words, ...parts] }];
}

export function buildChatBody(request: ChatRequest, options: RequestOptions): object {
  const { system, tools, temperature, maxOutput } = request;
  const messages = request.messages.flatMap((message) =>
    message.role === 'assistant'
      ? [assistantMessage(message, options)]
      : userMessages(message),
  );
  return {
    model: request.model,
    messages: system ? [{ role: 'system', content: system }, ...messages] : messages,
    stream: true,
    ...(options.streamUsage && { stream_options: { include_usage: true } }),
    ...(tools?.length && {
      tools: tools.map(({ name, description, inputSchema }) => ({
        type: 'function',
        function: { name, description, parameters: inputSchema },
      })),
    }),
    ...(temperature !== undefined && { temperature }),
    ...(maxOutput !== undefined && {
      [options.maxTokensField ?? 'max_tokens']: maxOutput,
    }),
  };
}
