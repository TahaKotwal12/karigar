import type { ChatMode } from '../modes';

/** What a command may ask the app to do. The host fills these in. */
export interface SlashContext {
  /** Asks for a mode; true when that mode is now in force (a refusal gives false). */
  setMode(mode: ChatMode): boolean;
  newChat(): void;
  stop(): void;
  /** Plain words about what this chat has used so far. */
  cost(): string;
  /** The project rules in use, as plain words. */
  rules(): Promise<string>;
  /** The name of the model a message would go to. */
  model(): string | undefined;
}

/** What a command gives back: words to show, and maybe a message to send on. */
export interface SlashResult {
  reply?: string;
  /** Sent to the agent as a normal message after the reply. */
  send?: string;
  /** The app said no (the reason was already shown): the typed text goes back to the box. */
  refused?: boolean;
  /** There is no such command: the typed text goes back to the box. */
  unknown?: boolean;
}

export interface SlashCommand {
  /** Lower case letters, digits and "-", starting with a letter. Typed after "/". */
  name: string;
  /** One line for /help and the menu. */
  summary: string;
  run(
    args: string,
    context: SlashContext,
    registry: SlashRegistryView,
  ): SlashResult | Promise<SlashResult>;
}

/** The part of the registry a command may look at (for /help). */
export interface SlashRegistryView {
  list(): readonly SlashCommand[];
}
