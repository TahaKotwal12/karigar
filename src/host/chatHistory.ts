/** The saved chats, as the chat controller sees them. */
import type { AgentEvent } from '../core/types';
import type { SavedChat } from '../../webview/src/protocol';
import type { CreateAgent } from './controller';

export interface OpenedChat {
  /** What the screen replays. */
  events: AgentEvent[];
  /** The chat was cut off in the middle of a run. */
  interrupted: boolean;
  /** An agent that carries the chat on. */
  createAgent: CreateAgent;
  /** Lets go of the chat when it is not going to be used. */
  close(): Promise<void>;
}

export interface HistoryPort {
  /** Newest first, only chats of the open folder. */
  list(): Promise<SavedChat[]>;
  remove(id: string): Promise<void>;
  /** Rejects when the chat is damaged or belongs to another folder. */
  open(id: string): Promise<OpenedChat>;
}
