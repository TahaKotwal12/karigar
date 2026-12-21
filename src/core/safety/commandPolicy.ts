/**
 * Judges a shell command: deny, ask or allow. A chain is as risky as its riskiest
 * part. "allow" is used only when the user turned on auto-approval of safe
 * commands. The deny list is a safety net, not a sandbox: a determined script can
 * hide what it does, which is why everything unknown is "ask".
 */
import {
  denial,
  DOWNLOADERS,
  isSafe,
  isShell,
  programOf,
  runsItsInput,
  writesSystemPath,
  type Program,
} from './commandRules';
import { parseCommand, type Parsed } from './shellParse';

export interface CommandVerdict {
  decision: 'allow' | 'ask' | 'deny';
  reason: string;
  /**
   * For "allow": file arguments. Confine each one (links!) and check the ignore
   * rules before running without asking.
   */
  paths?: string[];
}

export interface PolicyOptions {
  allowPush?: boolean;
}

/** Longer commands are never auto-run, and far longer ones are refused. */
const LONG = 10_000;
const TOO_LONG = 100_000;
const MAX_DEPTH = 5;
// Anchored and bounded so a long command cannot make it crawl.
const FORK_BOMB = /(?<![\w:])([\w:]{1,40})\(\)\{[^}]{0,200}\1\|\1[&;]/;

/** Undoes the usual disguises: look-alike letters, $IFS, line continuations. */
function normalise(command: string): string {
  return (
    command
      .normalize('NFKC')
      .replace(/\$\{IFS\}|\$IFS\b/g, ' ')
      .replace(/[\\^`]\r?\n/g, '')
      // "r\m" and "su^do" run as rm and sudo.
      .replace(/(?<=[A-Za-z])[\\^](?=[A-Za-z]+(\s|$))/g, '')
  );
}

/** The command text handed to another shell, as in `bash -c "..."`. */
function innerCommand({ name, args }: Program): string | undefined {
  if (name === 'eval') return args.join(' ');
  if (name === 'find') {
    const at = args.findIndex((a) => /^-exec(dir)?$/.test(a));
    return at < 0 ? undefined : args.slice(at + 1).join(' ');
  }
  if (!isShell(name)) return undefined;
  const at = args.findIndex((a) => /^(-[a-z]*c|-command|\/c|\/k)$/i.test(a));
  return at < 0 ? undefined : args.slice(at + 1).join(' ');
}

const downloads = (command: string) =>
  parseCommand(command).parts.some((p) => DOWNLOADERS.has(programOf(p.words).name));

/** True when what gets run is itself the result of a substitution. */
function runsSubstitution({ name, args }: Program): boolean {
  if (name === '$()') return true;
  // In "node check.js $(x)" the result is only data for check.js.
  const code = args.find((a) => !a.startsWith('-'));
  return runsItsInput(name) && (code?.includes('$()') ?? false);
}

/** Runs text that came from the network. */
function runsDownload({ parts, nested }: Parsed): boolean {
  const fromSubstitution = nested.some(downloads);
  let piped = false;
  let previous: Program | undefined;
  for (const part of parts) {
    const program = programOf(part.words);
    const { name } = program;
    if (!['|', '|&'].includes(part.joinedBy)) piped = false;
    if (piped && runsItsInput(name)) return true;
    if (fromSubstitution && runsSubstitution(program)) return true;
    // PowerShell: `iex (iwr x)`.
    const wraps = part.joinedBy === '(' && previous && runsItsInput(previous.name);
    if (wraps && DOWNLOADERS.has(name)) return true;
    piped ||= DOWNLOADERS.has(name);
    previous = program;
  }
  return false;
}

/** The first reason found to refuse, looking into every nested command. */
function findDenial(
  command: string,
  options: PolicyOptions,
  depth: number,
): string | undefined {
  if (depth > MAX_DEPTH) return 'nested too deeply to check';
  if (FORK_BOMB.test(command.replace(/\s/g, ''))) return 'fork bomb';
  const parsed = parseCommand(command);
  if (runsDownload(parsed)) return 'runs a downloaded script';
  const inner = [...parsed.nested];

  for (const part of parsed.parts) {
    const program = programOf(part.words);
    if (part.writes.some(writesSystemPath)) return 'writes into a system folder';
    const reason = denial(program, options.allowPush ?? false);
    if (reason) return reason;
    const handedOn = innerCommand(program);
    if (handedOn !== undefined) inner.push(handedOn);
  }
  for (const text of inner) {
    const found = findDenial(text, options, depth + 1);
    if (found) return found;
  }
  return undefined;
}

/** Allowed only when every character and every part is plainly harmless. */
function safePaths(command: string): string[] | undefined {
  // Anything the shell could expand, redirect or disguise means "ask".
  if (!/^[\w ./=@:,'"|&;-]+$/.test(command)) return undefined;
  if (/(?<!&)&(?!&)/.test(command)) return undefined;
  const { parts, unterminated } = parseCommand(command);
  const safe = parts.every(
    (part) =>
      ['', '|', '||', '&&', ';'].includes(part.joinedBy) &&
      // The first word must be the program itself: no VAR=x, no wrappers.
      programOf(part.words).name === part.words[0] &&
      isSafe(programOf(part.words)),
  );
  if (unterminated || !parts.length || !safe) return undefined;
  return parts
    .map((part) => programOf(part.words))
    .filter(({ name }) => ['ls', 'dir', 'cat'].includes(name))
    .flatMap(({ args }) => args.filter((a) => !a.startsWith('-')));
}

export function evaluateCommand(
  command: string,
  options: PolicyOptions = {},
): CommandVerdict {
  const blocked = (reason: string): CommandVerdict => ({
    decision: 'deny',
    reason: `Blocked: ${reason}.`,
  });
  if (command.length > TOO_LONG) return blocked('too long to check');
  // cmd.exe has no "#" comments, so "echo # & x" runs x there.
  const hashed = /#[^\n]*[&|]/.test(command) ? command.replaceAll('#', ' ') : command;
  // Every reading: undoing disguises can also damage a Windows path.
  const reason =
    findDenial(command, options, 0) ??
    findDenial(normalise(command), options, 0) ??
    findDenial(hashed, options, 0);
  if (reason) return blocked(reason);

  const paths = command.length > LONG ? undefined : safePaths(command);
  return paths
    ? { decision: 'allow', reason: 'Only reads files or runs project checks.', paths }
    : { decision: 'ask', reason: 'Karigar cannot be sure this command is harmless.' };
}
