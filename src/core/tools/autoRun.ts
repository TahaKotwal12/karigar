/** May this command run without asking? Every condition must hold. */
import type { CommandVerdict } from '../safety/commandPolicy';
import { confine } from '../safety/confinement';
import { loadIgnore } from '../safety/ignore';
import { programOf } from '../safety/commandRules';
import { parseCommand } from '../safety/shellParse';
import type { ToolContext } from './types';

/** These git commands print file contents, which may include a committed secret. */
function printsFiles(command: string): boolean {
  return parseCommand(command).parts.some(({ words }) => {
    const { name, args } = programOf(words);
    if (name !== 'git') return false;
    const [action, ...rest] = args;
    const patch = rest.includes('-p');
    if (action === 'log') return patch;
    // "show <id>" prints a file when the id names one, whatever the flags.
    if (action === 'show' && rest.some((a) => !a.startsWith('-'))) return true;
    const summary = rest.some((a) => /^(--stat|--name-only|--name-status|-s)$/.test(a));
    return (action === 'diff' || action === 'show') && (patch || !summary);
  });
}

/** Shells disagree about quotes and ";", so what runs could differ from what was judged. */
function ambiguous(command: string, platform: NodeJS.Platform): boolean {
  return /["']/.test(command) || (platform === 'win32' && command.includes(';'));
}

/** Names the command reads must really be inside the workspace and not ignored. */
async function pathsAreOpen(
  context: ToolContext,
  folder: string,
  paths: readonly string[],
): Promise<boolean> {
  const { fs, root, platform } = context;
  const ignore = await loadIgnore(fs, root);
  if (folder && ignore.isIgnored(folder, true)) return false;
  for (const path of paths) {
    const name = folder ? `${folder}/${path}` : path;
    try {
      const found = await confine(fs, root, name, { platform });
      const isDirectory = (await fs.stat(found.absolute))?.type === 'directory';
      const hidden = [found.requested, found.relative].some((n) =>
        ignore.isIgnored(n, isDirectory),
      );
      if (hidden) return false;
    } catch {
      // Outside the workspace, or unreadable: let the user decide.
      return false;
    }
  }
  return true;
}

export async function mayAutoRun(
  context: ToolContext,
  command: string,
  folder: string,
  verdict: CommandVerdict,
): Promise<boolean> {
  if (verdict.decision !== 'allow' || !context.commands?.autoApproveSafe) return false;
  // Without a record of what was written, assume the worst.
  if (!context.session || context.session.sensitiveWritten) return false;
  const platform = context.platform ?? process.platform;
  if (ambiguous(command, platform) || printsFiles(command)) return false;
  return pathsAreOpen(context, folder, verdict.paths ?? []);
}

/** What the approval card says. A safe-looking command still has to explain the question. */
export function whyAsk(context: ToolContext, verdict: CommandVerdict): string {
  if (verdict.decision !== 'allow') return verdict.reason;
  const looks = 'It looks like a project check or a read, but';
  if (!context.commands?.autoApproveSafe) {
    return `${looks} running commands without asking is turned off.`;
  }
  if (context.session?.sensitiveWritten) {
    return `${looks} a script, settings or instruction file may have been edited, or this run was resumed.`;
  }
  return `${looks} Karigar is not sure enough to run it without asking.`;
}
