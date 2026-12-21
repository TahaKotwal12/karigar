/** The strategy for models that can only write text. One tool call per reply. */
import type { Block, Message, StreamEvent, ToolSpec } from '../types';
import { toToolDefinitions } from '../tools/schema';
import type { StrategyEvent, ToolCallStrategy } from './types';
import { XmlCallParser } from './xmlParser';
import { renderToolCall, renderToolPrompt, renderToolResult } from './xmlPrompt';

/** Turns tool blocks in the history into the text form the model knows. */
function asText(messages: Message[]): Message[] {
  const names = new Map<string, string>();
  const convert = (block: Block): Block => {
    if (block.type === 'tool_use') {
      names.set(block.id, block.name);
      return { type: 'text', text: renderToolCall(block.name, block.input) };
    }
    if (block.type !== 'tool_result') return block;
    const name = names.get(block.toolUseId) ?? 'unknown';
    return { type: 'text', text: renderToolResult(name, block.content, block.isError) };
  };
  return messages.map(({ role, content }) => ({ role, content: content.map(convert) }));
}

async function* read(
  events: AsyncIterable<StreamEvent>,
  tools: readonly ToolSpec[],
): AsyncGenerator<StrategyEvent> {
  const parser = new XmlCallParser(toToolDefinitions(tools));
  for await (const event of events) {
    if (event.type === 'text_delta') {
      const text = parser.push(event.text);
      if (text) yield { type: 'text_delta', text };
      continue;
    }
    // No tools were offered natively, so a native call is not one of ours.
    if (event.type === 'tool_call') continue;
    if (event.type !== 'done') {
      yield event;
      continue;
    }
    const { text, call, error } = parser.end();
    if (text) yield { type: 'text_delta', text };
    // A refused or filtered reply gets nothing run.
    const usable = event.stopReason !== 'other';
    if (error) yield { type: 'tool_error', error };
    if (call && usable) yield { type: 'tool_call', ...call };
    const called = call && usable && event.stopReason !== 'max_tokens';
    const plain = event.stopReason === 'tool_use' ? 'end' : event.stopReason;
    yield { type: 'done', stopReason: called ? 'tool_use' : plain };
  }
}

export const xmlStrategy: ToolCallStrategy = {
  kind: 'xml',
  prepare: (request, tools) => {
    const docs = tools.length ? renderToolPrompt(toToolDefinitions(tools)) : '';
    const system = [request.system, docs].filter(Boolean).join('\n\n');
    return { ...request, tools: undefined, system, messages: asText(request.messages) };
  },
  read,
};
