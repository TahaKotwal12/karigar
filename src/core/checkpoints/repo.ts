/** One shadow repository: how git is called and which files it may look at. */
import { posix } from 'node:path';
import ignore from 'ignore';
import { CheckpointError, FileSystemError } from '../errors';
import type { FileSystemPort, GitPort } from '../ports';

/** Kept out whatever the project's ignore files say. */
const NEVER_NEEDED = [
  '.git',
  'node_modules/',
  'dist/',
  'build/',
  '.venv/',
  '__pycache__/',
  '.karigar/runs/',
];

/**
 * Files that usually hold passwords are never copied. A pathspec is used because a
 * "!" line in .gitignore would overrule an exclude file.
 */
const SECRET_FILES = ['.env', '.env.*', '.env-*', '.env_*', '.envrc', '*.env'];
export const VISIBLE = [
  '.',
  ...SECRET_FILES.map((name) => `:(exclude,glob,icase)**/${name}`),
];

export const splitZero = (text: string) => text.split('\0').filter(Boolean);

export class Repo {
  constructor(
    private readonly git: GitPort,
    private readonly fs: FileSystemPort,
    readonly root: string,
    readonly gitDir: string,
  ) {}

  /** Output of a git command that has to succeed. */
  async run(args: readonly string[], signal?: AbortSignal): Promise<string> {
    const options = { gitDir: this.gitDir, workTree: this.root, signal };
    const result = await this.git.run(args, options);
    if (result.exitCode !== 0) {
      throw new CheckpointError('failed', { cause: result.stderr.slice(0, 500) });
    }
    return result.stdout;
  }

  async create(signal?: AbortSignal): Promise<void> {
    if (!(await this.fs.stat(posix.join(this.gitDir, 'HEAD')))) {
      await this.fs.createDirectory(this.gitDir);
      await this.run(['init', '--quiet', '--template='], signal);
    }
    // Left behind if the editor was closed in the middle of a step.
    await this.unlock();
    // Store bytes exactly: no line-ending or filter rewriting by .gitattributes.
    await this.save('info/attributes', '* -text -filter -ident -working-tree-encoding\n');
  }

  async unlock(): Promise<void> {
    const head = await this.read(posix.join(this.gitDir, 'HEAD'));
    const branch = /^ref: (refs\/heads\/[\w./-]+)/.exec(head)?.[1];
    for (const name of ['index', 'HEAD', ...(branch ? [branch] : [])]) {
      const lock = posix.join(this.gitDir, `${name}.lock`);
      if (await this.fs.stat(lock)) await this.fs.delete(lock);
    }
  }

  private async read(path: string): Promise<string> {
    try {
      return new TextDecoder().decode(await this.fs.readFile(path));
    } catch (error) {
      if (error instanceof FileSystemError && error.code === 'not_found') return '';
      throw error;
    }
  }

  private save(name: string, text: string): Promise<void> {
    const data = new TextEncoder().encode(text);
    return this.fs.writeFile(posix.join(this.gitDir, name), data);
  }

  private karigarIgnore(): Promise<string> {
    return this.read(posix.join(this.root, '.karigarignore'));
  }

  /** Lets git skip these early. A "!" line in .gitignore can overrule this file. */
  async writeExcludes(): Promise<void> {
    const lines = [await this.karigarIgnore(), ...NEVER_NEEDED];
    await this.save('info/exclude', `${lines.join('\n')}\n`);
  }

  /** The last word on what is left out: the project's .gitignore cannot undo it. */
  async isLeftOut(): Promise<(path: string) => boolean> {
    const builtIn = ignore().add(NEVER_NEEDED);
    const project = ignore().add(await this.karigarIgnore());
    return (path) => builtIn.ignores(path) || project.ignores(path);
  }

  private async list(args: string[], signal?: AbortSignal): Promise<string[]> {
    const out = await this.run(['ls-files', '-z', ...args, '--', ...VISIBLE], signal);
    return [...new Set(splitZero(out))];
  }

  /** Files git would put in a snapshot. `fresh` lists only new and changed ones. */
  async files(fresh: boolean, signal?: AbortSignal): Promise<string[]> {
    const which = fresh ? ['--others', '--modified'] : ['--others', '--cached'];
    const leftOut = await this.isLeftOut();
    const found = await this.list([...which, '--exclude-standard'], signal);
    return found.filter((path) => !leftOut(path));
  }

  private async withList(
    args: string[],
    paths: string[],
    signal?: AbortSignal,
  ): Promise<void> {
    if (paths.length === 0) return;
    await this.save('karigar-paths', paths.join('\0'));
    const from = `--pathspec-from-file=${posix.join(this.gitDir, 'karigar-paths')}`;
    const flags = [from, '--pathspec-file-nul'];
    await this.run(['--literal-pathspecs', ...args, ...flags], signal);
  }

  /** Makes the index match the folder. */
  async stage(signal?: AbortSignal): Promise<void> {
    const leftOut = await this.isLeftOut();
    // Newly ignored files must not stay behind with their old content.
    const stale = (await this.list(['--cached'], signal)).filter(leftOut);
    await this.withList(['rm', '--cached', '--quiet', '--force'], stale, signal);
    const files: string[] = [];
    const gone: string[] = [];
    for (const path of await this.files(true, signal)) {
      if (path.endsWith('/')) continue;
      const info = await this.fs.stat(posix.join(this.root, path));
      // Never hand a folder to a forced add: it would take everything inside,
      // ignored and secret files too. Its wanted files are listed one by one.
      if (info && info.type !== 'directory') files.push(path);
      else gone.push(path);
    }
    const drop = ['rm', '--cached', '--quiet', '--force', '--ignore-unmatch'];
    await this.withList(drop, gone, signal);
    // Forced because the list is already filtered.
    await this.withList(['add', '--force'], files, signal);
  }
}
