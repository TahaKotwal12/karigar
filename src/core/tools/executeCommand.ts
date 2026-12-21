import * as z from 'zod';
import { AbortedError } from '../errors';
import type { TerminalResult } from '../ports';
import { evaluateCommand } from '../safety/commandPolicy';
import { confine } from '../safety/confinement';
import { createRedactor } from '../safety/redact';
import { checkRoleCommand } from '../safety/roleCommands';
import { mayAutoRun, whyAsk } from './autoRun';
import { commandEnv } from './commandEnv';
import { defineTool, fail, ok, type ToolContext, type ToolOutcome } from './types';

const TAIL = 8000;
const DEFAULT_TIMEOUT_SEC = 120;
const MAX_TIMEOUT_SEC = 600;
/** Timers break above about 24 days; a day is already far too long. */
const LONGEST_SEC = 86_400;

/** Colour and cursor codes only clutter what the model reads. */
const ANSI = /\u001b(\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(\u0007|\u001b\\)|[@-_])/g;

function report(result: TerminalResult, secrets: string[], seconds: number): ToolOutcome {
  // Hide secrets before cutting, so a cut cannot leave half of one visible.
  const clean = createRedactor(secrets)(result.output.replace(ANSI, ''));
  const tail =
    clean.length > TAIL ? `[earlier output left out]\n${clean.slice(-TAIL)}` : clean;
  const status = result.timedOut
    ? `Stopped: it was still running after ${seconds} seconds.`
    : `Exit code ${result.exitCode ?? 'none (the program was killed)'}.`;
  const content = `${status}\n${tail || '(no output)'}`;
  return result.exitCode === 0 && !result.timedOut ? ok(content) : fail(content);
}

/** The folder to run in, or why not. */
async function folderFor(context: ToolContext, cwd: string) {
  const { fs, root, platform } = context;
  const found = await confine(fs, root, cwd, { platform });
  const isFolder = (await fs.stat(found.absolute))?.type === 'directory';
  return isFolder ? found : `"${cwd}" is not a folder in the workspace.`;
}

export const executeCommandTool = defineTool({
  name: 'execute_command',
  description:
    'Run a shell command in the workspace and get the last 8000 characters of its output. ' +
    'The user may have to approve it. Programs that wait for typing or never end will be stopped.',
  risk: 'exec',
  inputSchema: z.strictObject({
    command: z.string().trim().min(1).describe('The command line to run'),
    cwd: z.string().min(1).optional().describe('Folder relative to the workspace'),
    timeoutSec: z.int().min(1).optional().describe('Seconds before it is stopped'),
  }),
  async run({ command, cwd = '.', timeoutSec }, context) {
    const { terminal } = context;
    if (!terminal) return fail('This session cannot run commands.');
    const verdict = evaluateCommand(command, {
      allowPush: context.commands?.allowPush,
    });
    if (verdict.decision === 'deny') {
      return fail(`${verdict.reason} Do not try to get around this; use another way.`);
    }
    if ((context.platform ?? process.platform) === 'win32' && /[\r\n]/.test(command)) {
      return fail('Send one line only: Windows would silently skip the rest.');
    }
    const folder = await folderFor(context, cwd);
    if (typeof folder === 'string') return fail(folder);
    const refusal = checkRoleCommand(context.role ?? '', command, {
      cwd: folder.relative,
      root: context.root,
      testGlobs: context.testGlobs,
    });
    if (refusal) {
      return {
        ...fail(`Blocked: ${refusal}. Do not try to get around this; use another way.`),
        warning: `Blocked a command: ${refusal}.`,
      };
    }

    if (await mayAutoRun(context, command, folder.relative, verdict)) {
      context.onAutoRun?.();
    } else {
      const decision = await context.approval.request(
        {
          kind: 'exec',
          command,
          cwd: folder.relative || '.',
          reason: whyAsk(context, verdict),
          toolUseId: context.toolUseId,
        },
        context.signal,
      );
      if (!decision.approved) {
        const why = decision.reason ? ` They said: ${decision.reason}` : '';
        return fail(`The user did not allow this command.${why}`);
      }
    }

    const usual = context.commands?.timeoutSec ?? DEFAULT_TIMEOUT_SEC;
    const wanted = Math.min(timeoutSec ?? usual, Math.max(usual, MAX_TIMEOUT_SEC));
    const seconds = Math.min(wanted, LONGEST_SEC);
    const { env, removed } = commandEnv(context.env ?? process.env);
    await context.beforeChange?.();
    const result = await terminal.run({
      command,
      cwd: folder.absolute,
      timeoutMs: seconds * 1000,
      env,
      signal: context.signal,
    });
    if (result.aborted) throw new AbortedError();
    return report(result, removed, seconds);
  },
});
