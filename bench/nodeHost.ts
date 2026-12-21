/**
 * The core's wall sockets, plugged into plain Node instead of VS Code, so the engine
 * can run with no window. Nobody is there to click, so approval is a fixed rule.
 */
import type { ChildProcess } from 'node:child_process';
import * as disk from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { FileSystemError, type FileSystemErrorCode } from '../src/core/errors';
import type {
  ApprovalDecision,
  ApprovalPort,
  ApprovalRequest,
  DirectoryEntry,
  FileStat,
  FileSystemPort,
  TerminalPort,
  TerminalRequest,
  TerminalResult,
} from '../src/core/ports';
import { killFamily, watch } from '../src/host/runProcess';

const CODES: Record<string, FileSystemErrorCode> = {
  ENOENT: 'not_found',
  EISDIR: 'is_directory',
  ENOTDIR: 'not_directory',
  EEXIST: 'not_directory',
  ENOTEMPTY: 'not_empty',
};

async function typed<T>(path: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? '';
    throw new FileSystemError(CODES[code] ?? 'unavailable', path, { cause: error });
  }
}

export class NodeFileSystem implements FileSystemPort {
  readFile(path: string): Promise<Uint8Array> {
    return typed(path, async () => new Uint8Array(await disk.readFile(path)));
  }

  writeFile(path: string, data: Uint8Array): Promise<void> {
    return typed(path, async () => {
      await disk.mkdir(dirname(path), { recursive: true });
      await disk.writeFile(path, data);
    });
  }

  appendFile(path: string, data: Uint8Array): Promise<void> {
    return typed(path, async () => {
      await disk.mkdir(dirname(path), { recursive: true });
      await disk.appendFile(path, data);
    });
  }

  rename(from: string, to: string): Promise<void> {
    return typed(from, () => disk.rename(from, to));
  }

  async stat(path: string): Promise<FileStat | undefined> {
    const own = await disk.lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined;
      throw new FileSystemError('unavailable', path, { cause: error });
    });
    if (!own) return undefined;
    const isSymlink = own.isSymbolicLink();
    const info = isSymlink ? await disk.stat(path).catch(() => undefined) : own;
    if (!info) return { type: 'missing', size: 0, isSymlink };
    const type = info.isDirectory() ? 'directory' : 'file';
    return { type, size: info.size, isSymlink };
  }

  readDirectory(path: string): Promise<DirectoryEntry[]> {
    return typed(path, async () => {
      const names = await disk.readdir(path);
      const entries = names.sort().map(async (name) => {
        const info = await this.stat(resolve(path, name));
        const { type = 'missing', isSymlink = false } = info ?? {};
        return { name, type, isSymlink };
      });
      return Promise.all(entries);
    });
  }

  createDirectory(path: string): Promise<void> {
    return typed(path, async () => void (await disk.mkdir(path, { recursive: true })));
  }

  delete(path: string, options: { recursive?: boolean } = {}): Promise<void> {
    return typed(path, async () => {
      const info = await disk.lstat(path);
      if (options.recursive) await disk.rm(path, { recursive: true });
      else if (info.isDirectory()) await disk.rmdir(path);
      else await disk.unlink(path);
    });
  }

  realPath(path: string): Promise<string> {
    return typed(path, () => disk.realpath(path));
  }
}

export class NodeTerminal implements TerminalPort {
  private readonly running = new Set<ChildProcess>();

  async run(request: TerminalRequest): Promise<TerminalResult> {
    if (request.signal?.aborted) {
      return { exitCode: null, output: '', timedOut: false, aborted: true };
    }
    return watch(request, this.running);
  }

  dispose(): void {
    this.running.forEach(killFamily);
  }
}

function inside(root: string, path: string): boolean {
  const found = relative(root, resolve(root, path));
  return found !== '..' && !found.startsWith(`..${sep}`) && !isAbsolute(found);
}

/**
 * Says yes to changes inside the temp folder and to running exactly the task's test
 * command. Everything else is refused: a real model is on the other end.
 */
export function benchApproval(root: string, testCommand: string): ApprovalPort {
  const refuse = (reason: string): ApprovalDecision => ({ approved: false, reason });
  const decide = (request: ApprovalRequest): ApprovalDecision => {
    if (request.kind === 'exec') {
      const same = request.command === testCommand && request.cwd === '.';
      return same
        ? { approved: true }
        : refuse(`Only this command may run here, from the top folder: ${testCommand}`);
    }
    if (request.kind === 'read') return refuse('Secret files are not read here.');
    if (request.kind === 'tool') return refuse('Plug-in tools are not used here.');
    const paths = request.kind === 'write' ? [request.path] : request.paths;
    return paths.every((path) => inside(root, path))
      ? { approved: true }
      : refuse('Only files inside the project may change.');
  };
  return { request: async (request) => decide(request) };
}
