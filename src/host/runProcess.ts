/**
 * Runs one shell command. It can start further programs, so stopping it means
 * stopping the whole family, not only the shell. No `vscode` here: the bench uses it too.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import type { TerminalRequest, TerminalResult } from '../core/ports';

/** Only the end of the output is kept in memory. */
const KEEP = 200_000;
/** A program left running in the background keeps the output open. */
const LINGER_MS = 2000;
/** If killing does not work, give up waiting after this long. */
const GIVE_UP_MS = 5000;

export function killFamily(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') {
    const system = process.env.SystemRoot ?? 'C:\\Windows';
    spawn(`${system}\\System32\\taskkill.exe`, ['/pid', `${child.pid}`, '/T', '/F'], {
      windowsHide: true,
    }).on('error', () => child.kill());
    return;
  }
  try {
    // A negative id means the whole process group.
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

function start({ command, cwd, env }: TerminalRequest) {
  return spawn(command, {
    cwd,
    env,
    shell: true,
    // Gives the command its own process group, so it can be killed whole.
    detached: process.platform !== 'win32',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** Keeps the last KEEP characters without copying them for every small chunk. */
function tailBuffer() {
  let chunks: string[] = [];
  let length = 0;
  const text = () => chunks.join('').slice(-KEEP);
  return {
    text,
    add(chunk: string) {
      chunks.push(chunk);
      length += chunk.length;
      if (length <= 2 * KEEP) return;
      chunks = [text()];
      length = KEEP;
    },
  };
}

/** Waits for the program, stopping it when time runs out or the task is stopped. */
export function watch(
  request: TerminalRequest,
  running: Set<ChildProcess>,
): Promise<TerminalResult> {
  const { timeoutMs, signal, onOutput } = request;
  return new Promise((resolve, reject) => {
    const child = start(request);
    running.add(child);
    const output = tailBuffer();
    let stopped: 'timeout' | 'abort' | undefined;
    const waits: NodeJS.Timeout[] = [];
    let done = false;

    const cleanUp = () => {
      done = true;
      running.delete(child);
      waits.forEach(clearTimeout);
      signal?.removeEventListener('abort', onAbort);
    };
    const finish = (code: number | null) => {
      if (done) return;
      cleanUp();
      child.stdout.destroy();
      child.stderr.destroy();
      resolve({
        exitCode: stopped ? null : code,
        output: output.text(),
        timedOut: stopped === 'timeout',
        aborted: stopped === 'abort',
      });
    };
    const stop = (why: 'timeout' | 'abort') => {
      stopped ??= why;
      killFamily(child);
      waits.push(setTimeout(() => finish(null), GIVE_UP_MS));
    };
    const onAbort = () => stop('abort');
    waits.push(setTimeout(() => stop('timeout'), timeoutMs));
    signal?.addEventListener('abort', onAbort, { once: true });

    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', (chunk: string) => {
        output.add(chunk);
        onOutput?.(chunk);
      });
    }
    child.on('error', (error) => {
      cleanUp();
      reject(error);
    });
    child.on('exit', (code) => {
      const abandon = () => {
        // Something it started is still running: do not leave it behind.
        killFamily(child);
        finish(code);
      };
      waits.push(setTimeout(abandon, LINGER_MS));
    });
    child.on('close', finish);
  });
}
