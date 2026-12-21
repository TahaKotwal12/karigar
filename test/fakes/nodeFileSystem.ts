/** A real-disk FileSystemPort for tests that need real git. */
import {
  appendFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  rmdir,
  stat,
  writeFile,
} from 'node:fs/promises';
import { dirname } from 'node:path';
import { FileSystemError } from '../../src/core/errors';
import type { FileSystemPort } from '../../src/core/ports';

async function typed<T>(path: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new FileSystemError(code === 'ENOENT' ? 'not_found' : 'unavailable', path);
  }
}

export const nodeFileSystem: FileSystemPort = {
  readFile: (path) => typed(path, () => readFile(path)),
  async writeFile(path, data) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data);
  },
  appendFile: (path, data) => appendFile(path, data),
  rename: (from, to) => rename(from, to),
  async stat(path) {
    const link = await lstat(path).catch(() => undefined);
    if (!link) return undefined;
    const isSymlink = link.isSymbolicLink();
    const target = isSymlink ? await stat(path).catch(() => undefined) : link;
    if (!target) return { type: 'missing', size: 0, isSymlink };
    const type = target.isDirectory() ? 'directory' : 'file';
    return { type, size: target.size, isSymlink };
  },
  async readDirectory(path) {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.map((entry) => ({
      name: entry.name,
      type: entry.isDirectory() ? 'directory' : 'file',
      isSymlink: entry.isSymbolicLink(),
    }));
  },
  async createDirectory(path) {
    await mkdir(path, { recursive: true });
  },
  async delete(path, options) {
    const info = await lstat(path);
    if (info.isDirectory() && !options?.recursive) await rmdir(path);
    else await rm(path, { recursive: options?.recursive ?? false });
  },
  realPath: (path) => realpath(path),
};
