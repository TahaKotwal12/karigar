/** What is never run, and what is harmless enough to run without asking. */
import { needsApprovalToRead } from './ignore';

export interface Program {
  /** Lower case, without folder or ".exe". */
  name: string;
  args: string[];
}

/** Programs that run another program, with their options that take a value. */
const WRAPPERS: Record<string, RegExp> = {
  env: /^-[uCS]$/,
  nohup: /^$/,
  nice: /^-n$/,
  time: /^$/,
  timeout: /^-[sk]$/,
  command: /^$/,
  builtin: /^$/,
  exec: /^-a$/,
  stdbuf: /^-[ioe]$/,
  setsid: /^$/,
  xargs: /^-[InPLdaEs]$/,
  wsl: /^-[du]$/,
  start: /^$/,
  'start-process': /^$/,
  call: /^$/,
  busybox: /^$/,
};
const KEYWORDS = new Set(['if', 'then', 'do', 'else', 'elif', 'while', 'until', '!']);

function basename(word: string): string {
  const last = word.replace(/^.*[\\/]/, '');
  return last.toLowerCase().replace(/\.(exe|cmd|bat|com)$/, '') || word;
}

/** Skips "VAR=x", shell keywords and wrappers to find what really runs. */
export function programOf(words: string[]): Program {
  // An index, not repeated slicing: a very long command must not freeze the editor.
  let at = 0;
  for (;;) {
    const word = words[at] ?? '';
    const name = basename(word);
    const options = Object.hasOwn(WRAPPERS, name) ? WRAPPERS[name] : undefined;
    if (/^[A-Za-z_]\w*=/.test(word) || KEYWORDS.has(word)) at++;
    else if (options && at + 1 < words.length) {
      at++;
      while (/^(-|\d|\/[a-z]$|\w+=)/i.test(words[at] ?? '')) {
        at += options.test(words[at] ?? '') ? 2 : 1;
      }
    } else return { name, args: words.slice(at + 1) };
  }
}

/** "/c/x", "//etc", "/./" and "dir/." all name something simpler. */
function tidy(path: string): string {
  return path
    .replaceAll('\\', '/')
    .replace(/^\/([a-z])(\/|$)/i, '$1:/')
    .replace(/\/{2,}/g, '/')
    .replace(/\/(\.(\/|$))+/g, '/')
    .replace(/(?<=.)\/\*?$/, '');
}

const SYSTEM =
  /^(\/(etc|usr|bin|sbin|lib|lib64|boot|sys|proc|system|library)|\/dev(?!\/(null|stdout|stderr)$)|[a-z]:\/?(windows|program files|programdata))(\/|$)/i;
/** The computer, a drive, a home folder, or the top of /var and /root. */
const WHOLE_TREE =
  /^(\/\*?|~|\$home|\$\{home\}|%userprofile%|\$env:userprofile|\$env:systemdrive|%systemdrive%|[a-z]:\/?\*?|(\/|[a-z]:\/)(home|users)(\/[^/]+)?|\/var|\/root)$/i;

export const writesSystemPath = (target: string) => SYSTEM.test(tidy(target));
const dangerousTarget = (arg: string) =>
  WHOLE_TREE.test(tidy(arg)) || writesSystemPath(arg);

const ALWAYS = new Set(
  'sudo doas su runas shutdown reboot halt poweroff diskpart format stop-computer restart-computer format-volume'.split(
    ' ',
  ),
);

const SHELL =
  /^(sh|bash|zsh|dash|ksh|fish|(python|perl|ruby|node)[\d.]*|iex|invoke-expression|powershell|pwsh|cmd)$/;
export const isShell = (name: string) => SHELL.test(name);
/** Also the ways to run text inside the current shell, or a substitution. */
export const runsItsInput = (name: string) =>
  isShell(name) || ['source', '.', 'eval', '$()'].includes(name);
export const DOWNLOADERS = new Set(
  'curl wget iwr irm invoke-webrequest invoke-restmethod'.split(' '),
);

const REMOVERS = new Set('rm rmdir rd del erase remove-item ri'.split(' '));
const MOVERS = new Set('mv move move-item mi'.split(' '));
const COPIERS = new Set('cp ln install copy xcopy robocopy copy-item cpi'.split(' '));
const WINDOWS_COPIERS = new Set('copy move xcopy robocopy'.split(' '));

/** The files a copy or move changes. Reading from a system folder is fine. */
function written(name: string, args: string[]): string[] {
  if (name === 'tee') return args;
  if (!COPIERS.has(name) && !MOVERS.has(name)) return [];
  // "/y" is a switch for the Windows tools; "/etc" is still a folder.
  const isFlag = (a: string) =>
    a.startsWith('-') ||
    (WINDOWS_COPIERS.has(name) && /^\/[a-z]+(:\S*)?$/i.test(a) && !writesSystemPath(a));
  const named = args.flatMap((a, i) => {
    if (/^(-[a-su-z]*t|--target-directory|-dest(ination)?)$/i.test(a)) {
      return [args[i + 1] ?? ''];
    }
    return a.startsWith('--target-directory=') ? [a.slice(a.indexOf('=') + 1)] : [];
  });
  const plain = args.filter((a) => !isFlag(a));
  // Moving a file away changes the source too.
  if (MOVERS.has(name)) return [...plain, ...named];
  if (named.length) return named;
  if (plain.length < 2) return [];
  return name === 'robocopy' ? plain.slice(1, 2) : plain.slice(-1);
}

function gitDenial(args: string[], allowPush: boolean): string | undefined {
  let at = 0;
  while ((args[at] ?? '').startsWith('-')) {
    const option = args[at] ?? '';
    if (option === '-c' && /^alias\./.test(args[at + 1] ?? '')) {
      return 'defines a git alias that can hide a command';
    }
    at += /^(-C|-c|--git-dir|--work-tree|--namespace|--config-env)$/.test(option) ? 2 : 1;
  }
  if (args[at] !== 'push') return undefined;
  const forced = args
    .slice(at + 1)
    .some((a) => /^(--force.*|--mirror|--delete|\+.+|-[a-z]*[fd][a-z]*)$/.test(a));
  if (forced) return 'forced or deleting git push';
  return allowPush ? undefined : 'git push is switched off';
}

/** Why this program may never run, or undefined. */
export function denial(program: Program, allowPush: boolean): string | undefined {
  const { name, args } = program;
  if (ALWAYS.has(name) || name.startsWith('mkfs')) return `"${name}" is never allowed`;
  if (name === 'dd' && args.some((a) => /^(if|of)=/.test(a))) return 'raw disk copy';
  if (name === 'git') return gitDenial(args, allowPush);

  const recursive = args.some((a) =>
    /^(-[a-z]*r[a-z]*|--recursive|-recurse|(\/[a-z])*\/s(\/[a-z])*)$/i.test(a),
  );
  const dangerous = args.some(dangerousTarget);
  if (REMOVERS.has(name) && recursive && dangerous) {
    return 'would delete a system or home folder';
  }
  if (/^(chmod|chown|chgrp)$/.test(name) && recursive && dangerous) {
    return 'would change permissions of a system folder';
  }
  const finds = args.some((a) => a === '-delete' || REMOVERS.has(a));
  if (name === 'find' && finds && dangerous) {
    return 'would delete a system or home folder';
  }
  if (written(name, args).some(writesSystemPath)) return 'writes into a system folder';
  return undefined;
}

const SECRET_FILE =
  /^(id_(rsa|dsa|ecdsa|ed25519)|credentials.*|secrets?|.*\.tfstate(\..*)?|.*secrets?\.(json|ya?ml|toml|txt|ini)|.*\.(pem|key|p12|pfx|jks|keystore))$/i;

/**
 * A name that stays inside the workspace and is not likely a secret. Hidden files
 * and folders are never auto-read. Links must still be checked by the caller.
 */
const insidePath = (arg: string) =>
  /^[\w./-][\w./@-]*$/.test(arg) &&
  !arg.startsWith('/') &&
  // "..." is Go's "and everything below".
  arg
    .split('/')
    .every(
      (p) => p === '.' || p === '...' || (!p.startsWith('.') && !SECRET_FILE.test(p)),
    ) &&
  !needsApprovalToRead(arg);

const only = (args: string[], flags: RegExp) =>
  args.every((a) => (a.startsWith('-') ? flags.test(a) : insidePath(a)));

const SAFE_SCRIPTS = new Set(['test', 'lint', 'build', 'typecheck']);
const GIT_FLAGS =
  /^(--stat|--oneline|--short|--cached|--staged|--name-only|--name-status|--graph|--all|--porcelain|-p|-s|-b|-\d+|-n\d*)$/;

/** True when the program only looks at things or runs the project's own checks. */
export function isSafe({ name, args }: Program): boolean {
  const [first = '', ...rest] = args;
  switch (name) {
    case 'git':
      return /^(status|diff|log|show)$/.test(first) && only(rest, GIT_FLAGS);
    case 'ls':
    case 'dir':
      return only(args, /^-[1alhtrSR]+$/);
    case 'pwd':
      return args.length === 0;
    case 'cat':
      return only(args, /^-n$/);
    case 'npm':
      if (first === 'test') return rest.length === 0;
      return first === 'run' && rest.length === 1 && SAFE_SCRIPTS.has(String(rest[0]));
    case 'npx':
      // --no-install: never fetch a package. "run": never sit in watch mode.
      return (
        first === '--no-install' &&
        rest[0] === 'vitest' &&
        rest[1] === 'run' &&
        only(rest.slice(2), /^$/)
      );
    case 'pytest':
      return only(args, /^(-q|-v|-vv|-x)$/);
    case 'go':
      return first === 'test' && only(rest, /^-v$/);
    case 'cargo':
      return first === 'test' && only(rest, /^(-q|-v)$/);
    default:
      return false;
  }
}
