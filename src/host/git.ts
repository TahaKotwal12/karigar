/** Runs the installed git for checkpoints, cut off from the user's git settings. */
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import { AbortedError } from '../core/errors';
import type { GitPort, GitResult } from '../core/ports';

// Git understands this on Windows too; Node's os.devNull it does not.
const devNull = '/dev/null';
const TIMEOUT_MS = 120_000;
const MAX_OUTPUT = 64 * 1024 * 1024;

/** No hooks, signing, line-ending changes or background watchers. */
const SETTINGS = [
  `core.hooksPath=${devNull}`,
  'core.autocrlf=false',
  'core.safecrlf=false',
  'core.fsmonitor=false',
  'core.longpaths=true',
  'core.quotepath=false',
  'commit.gpgsign=false',
  'gc.autoDetach=false',
  'advice.addEmbeddedRepo=false',
  'user.name=Karigar checkpoints',
  'user.email=checkpoints@karigar.invalid',
];

function environment(): NodeJS.ProcessEnv {
  const env = Object.fromEntries(
    // GIT_DIR, GIT_INDEX_FILE and friends could point at the user's repository.
    Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)),
  );
  return {
    ...env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: devNull,
    GIT_TERMINAL_PROMPT: '0',
  };
}

export class NodeGit implements GitPort {
  private found?: Promise<string | undefined>;

  constructor(private readonly options: { path?: string } = {}) {}

  /**
   * The full path of git. Windows would otherwise look in the current folder
   * first, so a "git.exe" planted in a project would run.
   */
  private locate(): Promise<string | undefined> {
    this.found ??= (async () => {
      const path = this.options.path ?? process.env.PATH ?? process.env.Path ?? '';
      const name = process.platform === 'win32' ? 'git.exe' : 'git';
      for (const folder of path.split(delimiter).filter(isAbsolute)) {
        const candidate = join(folder, name);
        const usable = await access(candidate, constants.X_OK).then(
          () => true,
          () => false,
        );
        if (usable) return candidate;
      }
      return undefined;
    })();
    return this.found;
  }

  /** Older git cannot be told to skip the user's global settings. */
  async isAvailable(): Promise<boolean> {
    const git = await this.locate();
    if (!git) return false;
    const text = await new Promise<string>((resolve) => {
      execFile(git, ['version'], { windowsHide: true }, (_, stdout) => resolve(stdout));
    });
    const [, major = 0, minor = 0] = /(\d+)\.(\d+)/.exec(text)?.map(Number) ?? [];
    return major > 2 || (major === 2 && minor >= 32);
  }

  async run(
    args: readonly string[],
    options: { gitDir: string; workTree: string; signal?: AbortSignal },
  ): Promise<GitResult> {
    const { gitDir, workTree, signal } = options;
    if (signal?.aborted) throw new AbortedError();
    const git = await this.locate();
    if (!git) return { exitCode: 127, stdout: '', stderr: 'git was not found' };
    const full = [
      ...SETTINGS.flatMap((setting) => ['-c', setting]),
      `--git-dir=${gitDir}`,
      `--work-tree=${workTree}`,
      ...args,
    ];
    return new Promise((resolve, reject) => {
      execFile(
        git,
        full,
        {
          cwd: workTree,
          env: environment(),
          signal,
          timeout: TIMEOUT_MS,
          maxBuffer: MAX_OUTPUT,
          windowsHide: true,
        },
        (error, stdout, stderr) => {
          if (signal?.aborted) return reject(new AbortedError());
          const code = error ? error.code : 0;
          // A text code (timeout, too much output) is still a failure.
          resolve({
            exitCode: typeof code === 'number' ? code : 1,
            stdout,
            stderr: stderr || (error?.message ?? ''),
          });
        },
      );
    });
  }
}
