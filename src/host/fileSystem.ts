/**
 * FileSystemPort on top of vscode.workspace.fs. Three jobs use Node instead:
 * VS Code has no "real path" and no "append", and its rename deletes the target
 * first, which would break atomic writes.
 */
import { appendFile, chmod, lstat, realpath, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import * as vscode from 'vscode';
import { FileSystemError, type FileSystemErrorCode } from '../core/errors';
import type { DirectoryEntry, EntryType, FileStat, FileSystemPort } from '../core/ports';

/** VS Code's and Node's names for the same failures. */
const CODES = new Map<unknown, FileSystemErrorCode>([
  ['FileNotFound', 'not_found'],
  ['ENOENT', 'not_found'],
  ['FileIsADirectory', 'is_directory'],
  ['EISDIR', 'is_directory'],
  ['FileNotADirectory', 'not_directory'],
  ['ENOTDIR', 'not_directory'],
  ['ENOTEMPTY', 'not_empty'],
  ['EINVAL', 'invalid_move'],
  // Something is in the way of a folder that has to be created.
  ['FileExists', 'not_directory'],
  ['EEXIST', 'not_directory'],
  ['NoPermissions', 'unavailable'],
  ['Unavailable', 'unavailable'],
  ['EPERM', 'unavailable'],
  ['EACCES', 'unavailable'],
  ['EBUSY', 'unavailable'],
  ['ELOOP', 'unavailable'],
]);

async function typed<T>(path: string, action: () => PromiseLike<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    const code = CODES.get((error as { code?: unknown }).code);
    if (code) throw new FileSystemError(code, path, { cause: error });
    throw error;
  }
}

function entryType(type: vscode.FileType): EntryType {
  if (type & vscode.FileType.Directory) return 'directory';
  // A link with neither bit points nowhere.
  return type & vscode.FileType.File ? 'file' : 'missing';
}

const isLink = (type: vscode.FileType) => Boolean(type & vscode.FileType.SymbolicLink);
const uri = (path: string) => vscode.Uri.file(path);

export class VsCodeFileSystem implements FileSystemPort {
  readFile(path: string): Promise<Uint8Array> {
    return typed(path, () => vscode.workspace.fs.readFile(uri(path)));
  }

  writeFile(path: string, data: Uint8Array): Promise<void> {
    return typed(path, async () => {
      await vscode.workspace.fs.createDirectory(uri(dirname(path)));
      await vscode.workspace.fs.writeFile(uri(path), data);
    });
  }

  appendFile(path: string, data: Uint8Array): Promise<void> {
    return typed(path, async () => {
      await vscode.workspace.fs.createDirectory(uri(dirname(path)));
      await appendFile(path, data);
    });
  }

  async rename(from: string, to: string): Promise<void> {
    try {
      // A script that was runnable must stay runnable after an atomic save.
      const old = await lstat(to).catch(() => undefined);
      // Some network drives refuse this; saving still matters more.
      if (old?.isFile()) await chmod(from, old.mode).catch(() => {});
      await typed(from, () => rename(from, to));
    } catch (error) {
      // Windows reports "not permitted" when the target is a folder.
      const target = await lstat(to).catch(() => undefined);
      if (target?.isDirectory()) {
        throw new FileSystemError('is_directory', to, { cause: error });
      }
      throw error;
    }
  }

  async stat(path: string): Promise<FileStat | undefined> {
    try {
      const { type, size } = await typed(path, () => vscode.workspace.fs.stat(uri(path)));
      return { type: entryType(type), size, isSymlink: isLink(type) };
    } catch (error) {
      const code = error instanceof FileSystemError ? error.code : undefined;
      // "not_directory": a part of the path is a file, so nothing is there.
      if (code === 'not_found' || code === 'not_directory') return undefined;
      throw error;
    }
  }

  async readDirectory(path: string): Promise<DirectoryEntry[]> {
    const entries = await typed(path, () => vscode.workspace.fs.readDirectory(uri(path)));
    return entries.map(([name, type]) => ({
      name,
      type: entryType(type),
      isSymlink: isLink(type),
    }));
  }

  createDirectory(path: string): Promise<void> {
    return typed(path, () => vscode.workspace.fs.createDirectory(uri(path)));
  }

  async delete(path: string, options: { recursive?: boolean } = {}): Promise<void> {
    const recursive = options.recursive ?? false;
    const info = await this.stat(path);
    if (!info) throw new FileSystemError('not_found', path);
    if (!recursive && !info.isSymlink && info.type === 'directory') {
      const inside = await this.readDirectory(path);
      if (inside.length) throw new FileSystemError('not_empty', path);
    }
    await typed(path, () =>
      vscode.workspace.fs.delete(uri(path), { recursive, useTrash: false }),
    );
  }

  realPath(path: string): Promise<string> {
    return typed(path, () => realpath(path));
  }
}
