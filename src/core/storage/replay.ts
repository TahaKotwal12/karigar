/** Turns saved events back into the state a session needs to carry on. */
import type { AgentEvent, Block, MeterSnapshot, Message } from '../types';

export interface SessionState {
  /** What the log holds, which may end with a call nobody answered. */
  messages: Message[];
  usage?: MeterSnapshot;
  /** The model asked something and has had no answer. */
  waiting: boolean;
  /** A run started and never ended. */
  interrupted: boolean;
  sensitiveWritten: boolean;
}

const isMessage = (value: unknown): value is Message => {
  const message = value as Partial<Message> | null;
  return (
    (message?.role === 'user' || message?.role === 'assistant') &&
    Array.isArray(message.content)
  );
};

export class Replayer {
  private messages: Message[] = [];
  private usage?: MeterSnapshot;
  private waiting = false;
  private running = false;
  private sensitive = false;

  apply(event: AgentEvent): void {
    switch (event.type) {
      case 'history':
        // A damaged line is skipped, never allowed to stop the session loading.
        if (Array.isArray(event.messages) && event.messages.every(isMessage)) {
          this.messages = [...this.messages.slice(0, event.from), ...event.messages];
        }
        break;
      case 'usage':
        this.usage = event.meter ?? this.usage;
        break;
      case 'run_started':
        this.running = true;
        this.waiting = false;
        break;
      case 'run_waiting':
        this.running = false;
        this.waiting = true;
        break;
      case 'run_finished':
        this.running = false;
        // Nobody knows what an interrupted command changed.
        this.sensitive ||= event.status === 'interrupted';
        break;
      case 'sensitive_written':
        this.sensitive = true;
        break;
      case 'state_snapshot':
        this.usage = event.meter ?? this.usage;
        this.waiting = event.waiting;
        this.running = event.running;
        this.sensitive ||= event.sensitive;
        break;
    }
  }

  /** Enough to start a new log file with. */
  snapshot(): AgentEvent[] {
    return [
      { type: 'history', from: 0, messages: this.messages },
      {
        type: 'state_snapshot',
        meter: this.usage,
        waiting: this.waiting,
        running: this.running,
        sensitive: this.sensitive,
      },
    ];
  }

  state(): SessionState {
    return {
      messages: this.messages,
      usage: this.usage,
      waiting: this.waiting,
      interrupted: this.running,
      sensitiveWritten: this.sensitive,
    };
  }
}

const LOST =
  'Karigar was closed before this finished. It may have partly run: check before repeating it.';

/**
 * Answers every call left open, so a provider accepts the history again. A call is
 * answered only by the turn right after it: some servers reuse ids.
 */
export function repair(messages: readonly Message[]): Message[] {
  const out: Message[] = [];
  let open = new Set<string>();
  const push = (role: Message['role'], content: Block[]) => {
    const last = out.at(-1);
    if (content.length === 0) return;
    if (last?.role !== role) out.push({ role, content });
    else out[out.length - 1] = { role, content: [...last.content, ...content] };
  };
  const close = () => {
    push(
      'user',
      [...open].map((toolUseId) => ({
        type: 'tool_result',
        toolUseId,
        content: LOST,
        isError: true,
      })),
    );
    open = new Set();
  };
  for (const { role, content } of messages) {
    if (role === 'assistant') {
      close();
      push(role, content);
      open = new Set(content.flatMap((b) => (b.type === 'tool_use' ? [b.id] : [])));
    } else {
      // A result whose call was lost is refused by providers too.
      push(
        role,
        content.filter((b) => b.type !== 'tool_result' || open.delete(b.toolUseId)),
      );
    }
  }
  close();
  return out;
}
