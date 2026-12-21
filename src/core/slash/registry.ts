import { parseSlash } from './parse';
import type { SlashCommand, SlashContext, SlashRegistryView, SlashResult } from './types';

const NAME = /^[a-z][a-z0-9-]{0,29}$/;

/** `handled` is false for text that is not a command: send it to the agent as is. */
export type SlashOutcome = ({ handled: true } & SlashResult) | { handled: false };

/**
 * Every slash command lives here. To add one, register an object with a name, a
 * one-line summary and a `run` function; /help and the menu pick it up by themselves.
 */
export class SlashRegistry implements SlashRegistryView {
  private readonly commands = new Map<string, SlashCommand>();

  register(command: SlashCommand): this {
    if (!NAME.test(command.name)) {
      throw new Error(`"${command.name}" is not a good command name`);
    }
    if (this.commands.has(command.name)) {
      throw new Error(`The command /${command.name} already exists`);
    }
    this.commands.set(command.name, command);
    return this;
  }

  list(): readonly SlashCommand[] {
    return [...this.commands.values()];
  }

  get(name: string): SlashCommand | undefined {
    return this.commands.get(name.toLowerCase());
  }

  /** Runs the command in `text`. A failing command never throws; it says so. */
  async execute(text: string, context: SlashContext): Promise<SlashOutcome> {
    const parsed = parseSlash(text);
    if (!parsed) return { handled: false };
    const command = this.commands.get(parsed.name);
    if (!command) {
      return {
        handled: true,
        unknown: true,
        reply: `There is no command /${parsed.name}. Type /help to see the commands. To send it as a message, put a word before it.`,
      };
    }
    try {
      return { handled: true, ...(await command.run(parsed.args, context, this)) };
    } catch {
      return { handled: true, reply: `/${command.name} did not work. Try it again.` };
    }
  }
}
