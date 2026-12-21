import { MODE_INFO, type ChatMode } from '../modes';
import { SlashRegistry } from './registry';
import type { SlashCommand } from './types';

/** /ask, /act and /pipeline: switch mode; words after the name are sent as a message. */
function modeCommand(mode: ChatMode, summary: string): SlashCommand {
  return {
    name: mode,
    summary,
    run(args, context) {
      // A refusal (untrusted folder, busy) is explained by the app itself.
      if (!context.setMode(mode)) return { refused: true };
      const reply = `Now in ${MODE_INFO[mode].label} mode. ${MODE_INFO[mode].summary}`;
      if (mode === 'pipeline' && args) {
        return {
          reply: `${reply} (The words after /pipeline were not used: type them in the Pipeline box.)`,
        };
      }
      return args ? { reply, send: args } : { reply };
    },
  };
}

const model: SlashCommand = {
  name: 'model',
  summary: 'Show which model answers',
  run(_args, context) {
    const name = context.model();
    return {
      reply: name
        ? `The model is ${name}. To change it, open Karigar Settings.`
        : 'No model is set up yet. Run "Karigar: Set API Key" from the Command Palette.',
    };
  },
};

const help: SlashCommand = {
  name: 'help',
  summary: 'List the commands',
  run(_args, _context, registry) {
    const lines = registry.list().map((c) => `- \`/${c.name}\`: ${c.summary}`);
    return { reply: `Commands:\n${lines.join('\n')}` };
  },
};

/** The commands that come with Karigar. */
export function createSlashRegistry(): SlashRegistry {
  return new SlashRegistry()
    .register(modeCommand('ask', 'Read-only mode: answers questions, changes nothing'))
    .register(modeCommand('act', 'One agent that edits files and runs commands'))
    .register(modeCommand('pipeline', 'The verified team: plan, test, build, check'))
    .register({
      name: 'new',
      summary: 'Start a new chat',
      run: (_args, context) => (context.newChat(), {}),
    })
    .register({
      name: 'stop',
      summary: 'Stop the work in progress',
      run: (_args, context) => (context.stop(), { reply: 'Stopped.' }),
    })
    .register({
      name: 'restore',
      summary: 'Go back to a checkpoint (opens the Pipeline view)',
      run(_args, context) {
        if (!context.setMode('pipeline')) return { refused: true };
        return {
          reply:
            'When a run has ended, the Pipeline view lists its checkpoints under "Go back": press Restore next to one. Nothing changes until you press it.',
        };
      },
    })
    .register({
      name: 'cost',
      summary: 'Show the tokens and money used in this chat',
      run: (_args, context) => ({ reply: context.cost() }),
    })
    .register({
      name: 'rules',
      summary: 'Show the project rules in use',
      run: async (_args, context) => ({ reply: await context.rules() }),
    })
    .register(model)
    .register(help);
}
