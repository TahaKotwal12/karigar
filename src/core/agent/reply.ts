/** Collects one streamed reply into the message that goes into history. */
import type { ToolCallError } from '../errors';
import { newId } from '../ids';
import type { StrategyEvent } from '../toolcalls/types';
import type { AgentEvent, Block, ToolCall } from '../types';

export class Reply {
  readonly calls: ToolCall[] = [];
  /** Set when the model tried to call a tool and wrote it wrongly. */
  toolError?: ToolCallError;
  /** The reply stopped at the model's length limit. */
  truncated = false;
  private readonly blocks: Block[] = [];
  private text = '';
  /** Set once anything of this reply has been shown. */
  messageId?: string;

  constructor(private readonly emit: (event: AgentEvent) => void) {}

  private id(): string {
    if (!this.messageId) {
      this.messageId = newId();
      this.emit({ type: 'message_start', messageId: this.messageId, role: 'assistant' });
    }
    return this.messageId;
  }

  private flush(): void {
    if (this.text) this.blocks.push({ type: 'text', text: this.text });
    this.text = '';
  }

  add(event: StrategyEvent): void {
    if (event.type === 'text_delta') {
      this.text += event.text;
      this.emit({ type: 'text_delta', messageId: this.id(), text: event.text });
    } else if (event.type === 'reasoning_delta') {
      this.emit({ type: 'reasoning_delta', messageId: this.id(), text: event.text });
    } else if (event.type === 'reasoning_done') {
      this.flush();
      const { text, providerData } = event;
      this.blocks.push({ type: 'reasoning', text, providerData });
    } else if (event.type === 'tool_call') {
      this.flush();
      const { id, name, input, providerData } = event;
      const call = {
        id,
        name,
        input,
        ...(providerData !== undefined && { providerData }),
      };
      this.calls.push(call);
      this.blocks.push({ type: 'tool_use', ...call });
    } else if (event.type === 'done') {
      this.truncated = event.stopReason === 'max_tokens';
    } else if (event.type === 'tool_error') {
      this.toolError = event.error;
      const message = `${event.error.userMessage} Part of the reply was not shown.`;
      this.emit({ type: 'warning', message });
    }
  }

  finish(): Block[] {
    this.flush();
    return this.blocks;
  }

  /** What is safe to keep from a reply that broke off: only the words. */
  partial(): Block[] {
    return this.finish().filter((block) => block.type === 'text');
  }
}
