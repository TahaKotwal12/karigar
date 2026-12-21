/** The strategy for models that call tools themselves. */
import { toToolDefinitions } from '../tools/schema';
import type { StreamEvent } from '../types';
import type { ToolCallStrategy } from './types';

/**
 * Passes events on. From the first tool call onwards they are held until the
 * reply ends, so a refused or broken reply can never get a tool run. Order is
 * kept, because some providers need blocks sent back exactly as they arrived.
 */
async function* read(events: AsyncIterable<StreamEvent>) {
  const held: StreamEvent[] = [];
  const release = (runnable: boolean) =>
    held.splice(0).filter((e) => runnable || e.type !== 'tool_call');
  try {
    for await (const event of events) {
      if (event.type === 'done') {
        yield* release(['tool_use', 'max_tokens'].includes(event.stopReason));
        yield event;
      } else if (event.type === 'tool_call' || held.length) {
        held.push(event);
      } else {
        yield event;
      }
    }
  } catch (error) {
    // Usage must still be counted; the calls must not run.
    yield* release(false);
    throw error;
  }
  yield* release(false);
}

export const nativeStrategy: ToolCallStrategy = {
  kind: 'native',
  // Tool results need no rewriting: adapters understand the blocks.
  prepare: (request, tools) => ({
    ...request,
    ...(tools.length && { tools: toToolDefinitions(tools) }),
  }),
  read,
};
