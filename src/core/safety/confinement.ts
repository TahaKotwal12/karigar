/**
 * Keeps file access inside the workspace. Text checks come first, so a hostile
 * path (for example a network share) is refused before the disk is touched; then
 * symlinks are followed and the real location is checked again.
 */
import { posix, win32 } from 'node:path';
import { PolicyDeniedError } from '../errors';
import type { FileSystemPort } from '../ports';
import { redact } from './redact';

export interface Confined {
  /** The real location, safe to open. */
  absolute: string;
  /** Real location relative to the workspace, with forward slashes. */
  relative: string;
  /** What was asked for, relative to the workspace. Differs when links are used. */
  requested: string;
}

export interface ConfineOptions {
  platform?: NodeJS.Platform;
}

const deny = (reason: string) => new PolicyDeniedError(reason, redact);

const DEVICE = /^(con|prn|aux|nul|com\d|lpt\d) *(\..*)?$/i;
const SHORT_NAME = /^[^.]{1,6}~\d+(\.[^.]{0,3})?$/;

/** Windows quietly rewrites some names, which would slip past later rules. */
function checkWindowsNames(path: string): void {
  const rest = path.replace(/^[A-Za-z]:/, '');
  if (rest !== path && !/^[\\/]/.test(rest)) throw deny('drive-relative path');
  for (const part of rest.split(/[\\/]/)) {
    if (part === '' || part === '.' || part === '..') continue;
    if (part.includes(':')) throw deny('colon in a file name');
    if (/[. ]$/.test(part)) throw deny('file name ends with a dot or space');
    if (DEVICE.test(part)) throw deny('reserved device name');
    if (SHORT_NAME.test(part)) throw deny('short (8.3) file name');
  }
}

export async function confine(
  fs: FileSystemPort,
  root: string,
  requested: string,
  options: ConfineOptions = {},
): Promise<Confined> {
  const { platform = process.platform } = options;
  const windows = platform === 'win32';
  const path = windows ? win32 : posix;
  const fold = (value: string) =>
    windows || platform === 'darwin' ? value.toLowerCase() : value;

  if (!requested || requested.includes('\0')) throw deny('empty or broken path');
  const networkPath = windows && /^[\\/]{2}/.test(requested);
  if (windows && !networkPath) checkWindowsNames(requested);

  /** The path from `base` to `target`, or undefined when it leaves `base`. */
  const within = (base: string, target: string): string | undefined => {
    const found = path.relative(fold(base), fold(target));
    const leaves = found === '..' || found.startsWith(`..${path.sep}`);
    if (leaves || path.isAbsolute(found)) return undefined;
    // The same number of parts, in the original letters. (Counting characters
    // would break: some letters change length when lower-cased.)
    const count = found ? found.split(path.sep).length : 0;
    const parts = path.resolve(target).split(path.sep).filter(Boolean);
    return count ? parts.slice(-count).join('/') : '';
  };

  const base = path.resolve(root);
  const target = path.resolve(base, requested);
  // A network path is only looked at if the workspace itself is on that share.
  if (networkPath && within(base, target) === undefined) throw deny('network path');
  const realBase = await fs.realPath(base);
  const asked = within(base, target) ?? within(realBase, target);
  if (asked === undefined) throw deny('path is outside the workspace');
  // Network paths skipped the name check above.
  if (windows && asked) checkWindowsNames(asked);

  // Follow links on the part that exists; the rest is about to be created.
  let existing = target;
  const missing: string[] = [];
  let info = await fs.stat(existing);
  while (!info && path.dirname(existing) !== existing) {
    missing.unshift(path.basename(existing));
    existing = path.dirname(existing);
    info = await fs.stat(existing);
  }
  if (info?.type === 'missing') throw deny('link that points nowhere');

  const absolute = path.join(await fs.realPath(existing), ...missing);
  const relative = within(realBase, absolute);
  if (relative === undefined) throw deny('a link leads outside the workspace');
  return { absolute, relative, requested: asked };
}
