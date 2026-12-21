/**
 * Which files tools skip. Only the ignore files in the workspace root are read.
 * The built-in list cannot be switched back on by a project's "!" rule.
 */
import { posix } from 'node:path';
import ignore from 'ignore';
import { FileSystemError } from '../errors';
import type { FileSystemPort } from '../ports';

const BUILT_IN = [
  '.git',
  'node_modules',
  'dist',
  'build',
  '.venv',
  '__pycache__',
  '.karigar/runs',
  '**/.karigar/runs',
];

export interface IgnoreRules {
  /** `path` is relative to the workspace. */
  isIgnored(path: string, isDirectory?: boolean): boolean;
}

async function readIfThere(fs: FileSystemPort, path: string): Promise<string> {
  try {
    return new TextDecoder().decode(await fs.readFile(path));
  } catch (error) {
    if (error instanceof FileSystemError && error.code === 'not_found') return '';
    throw error;
  }
}

export async function loadIgnore(fs: FileSystemPort, root: string): Promise<IgnoreRules> {
  const builtIn = ignore().add(BUILT_IN);
  const project = ignore();
  // .karigarignore comes second so it can overrule .gitignore.
  for (const name of ['.gitignore', '.karigarignore']) {
    project.add(await readIfThere(fs, posix.join(root, name)));
  }

  return {
    isIgnored(path, isDirectory = false) {
      const clean = path.replaceAll('\\', '/').replace(/^(\.\/)+/, '');
      if (clean === '' || clean === '.') return false;
      // Anything not clearly inside the workspace is treated as off limits.
      if (!ignore.isPathValid(clean)) return true;
      const entry = isDirectory ? `${clean.replace(/\/$/, '')}/` : clean;
      return builtIn.ignores(entry) || project.ignores(entry);
    },
  };
}

/** Environment files usually hold passwords, so each read needs a yes. */
export function needsApprovalToRead(path: string): boolean {
  const name = path.replace(/^.*[\\/]/, '');
  return /^\.env([._-].*|rc)?$|\.env$/i.test(name);
}
