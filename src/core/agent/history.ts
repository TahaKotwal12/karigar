/**
 * The conversation. Every change is announced as an event, so the saved log can
 * rebuild exactly what the model was sent.
 */
import type { AgentEvent, Block, Message } from '../types';

export class History {
  messages: Message[];
  private saved: string[];

  constructor(
    private readonly emit: (event: AgentEvent) => void,
    /** What the log already holds. */
    logged: readonly Message[] = [],
  ) {
    this.messages = [...logged];
    this.saved = logged.map((message) => JSON.stringify(message));
  }

  replace(messages: readonly Message[]): void {
    this.messages = [...messages];
    const next = this.messages.map((message) => JSON.stringify(message));
    let from = 0;
    while (from < next.length && next[from] === this.saved[from]) from++;
    const changed = from < next.length || next.length < this.saved.length;
    this.saved = next;
    if (changed) {
      this.emit({ type: 'history', from, messages: this.messages.slice(from) });
    }
  }

  add(message: Message): void {
    this.replace([...this.messages, message]);
  }

  /** Keeps roles alternating: a second user turn joins the one before it. */
  addUser(content: Block[]): void {
    const last = this.messages.at(-1);
    if (last?.role !== 'user') return this.add({ role: 'user', content });
    const joined: Message = { role: 'user', content: [...last.content, ...content] };
    this.replace([...this.messages.slice(0, -1), joined]);
  }
}
