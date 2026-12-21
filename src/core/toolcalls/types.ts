import type { ToolCallError } from '../errors';
import type { ChatRequest } from '../providers/types';
import type { StreamEvent, ToolSpec } from '../types';

/** `tool_error` means the model tried to call a tool but wrote it wrongly. */
export type StrategyEvent = StreamEvent | { type: 'tool_error'; error: ToolCallError };

/**
 * How tools are offered to a model and how its requests are read back. The agent
 * loop always keeps history as tool_use and tool_result blocks and never needs to
 * know which strategy is in use.
 */
export interface ToolCallStrategy {
  readonly kind: 'native' | 'xml';
  /** The request to really send. */
  prepare(request: ChatRequest, tools: readonly ToolSpec[]): ChatRequest;
  /** Every `tool_call` that comes out of here may be run. */
  read(
    events: AsyncIterable<StreamEvent>,
    tools: readonly ToolSpec[],
  ): AsyncIterable<StrategyEvent>;
}
