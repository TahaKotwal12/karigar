import { posix } from 'node:path';
import { FileSystemError } from '../../src/core/errors';
import type { DirectoryEntry, FileStat, FileSystemPort } from '../../src/core/ports';

type Node =
  | { kind: 'file'; data: Uint8Array }
  | { kind: 'directory' }
  | { kind: 'link'; target: string };

const normalize = (path: string) => posix.resolve('/', path.replaceAll('\\', '/'));

export class InMemoryFileSystem implements FileSystemPort {
  private readonly nodes = new Map<string, Node>([['/', { kind: 'directory' }]]);

  constructor(files: Record<string, string> = {}) {
    for (const [path, text] of Object.entries(files)) {
      this.put(normalize(path), { kind: 'file', data: new TextEncoder().encode(text) });
    }
  }

  /** Test helper: makes `path` point at `target`, which may be relative. */
  symlink(path: string, target: string): void {
    this.put(normalize(path), { kind: 'link', target: target.replaceAll('\\', '/') });
  }

  async readFile(path: string): Promise<Uint8Array> {
    const real = this.resolve(path);
    const node = this.nodes.get(real);
    if (!node) throw new FileSystemError('not_found', path);
    if (node.kind !== 'file') throw new FileSystemError('is_directory', path);
    return node.data.slice();
  }

  async writeFile(path: string, data: Uint8Array): Promise<void> {
    const real = this.resolve(path);
    if (this.nodes.get(real)?.kind === 'directory') {
      throw new FileSystemError('is_directory', path);
    }
    this.put(real, { kind: 'file', data: data.slice() });
  }

  async appendFile(path: string, data: Uint8Array): Promise<void> {
    const node = this.nodes.get(this.resolve(path));
    const old = node?.kind === 'file' ? node.data : new Uint8Array();
    await this.writeFile(path, new Uint8Array([...old, ...data]));
  }

  async rename(from: string, to: string): Promise<void> {
    const source = this.entryPath(from);
    const target = this.entryPath(to);
    const moving = this.nodes.get(source);
    if (!moving) throw new FileSystemError('not_found', from);
    if (source === target) return;
    this.checkRename(moving, source, target);
    const moved = this.subtree(source).map((key) => [key, this.nodes.get(key)] as const);
    for (const [key] of moved) this.nodes.delete(key);
    for (const [key, node] of moved) {
      if (node) this.put(target + key.slice(source.length), node);
    }
  }

  async stat(path: string): Promise<FileStat | undefined> {
    const isSymlink = this.nodes.get(this.entryPath(path))?.kind === 'link';
    const node = this.nodes.get(this.resolve(path));
    if (node?.kind === 'file') {
      return { type: 'file', size: node.data.length, isSymlink };
    }
    if (node) return { type: 'directory', size: 0, isSymlink };
    return isSymlink ? { type: 'missing', size: 0, isSymlink } : undefined;
  }

  async readDirectory(path: string): Promise<DirectoryEntry[]> {
    const real = this.resolve(path);
    const node = this.nodes.get(real);
    if (!node) throw new FileSystemError('not_found', path);
    if (node.kind !== 'directory') throw new FileSystemError('not_directory', path);
    const children = [...this.nodes.keys()]
      .filter((key) => key !== '/' && posix.dirname(key) === real)
      .sort();
    return Promise.all(
      children.map(async (key) => {
        const info = await this.stat(key);
        return {
          name: posix.basename(key),
          type: info?.type ?? 'missing',
          isSymlink: info?.isSymlink ?? false,
        };
      }),
    );
  }

  async createDirectory(path: string): Promise<void> {
    const real = this.resolve(path);
    if (this.nodes.get(real)?.kind === 'file') {
      throw new FileSystemError('not_directory', path);
    }
    this.put(real, { kind: 'directory' });
  }

  async delete(path: string, options: { recursive?: boolean } = {}): Promise<void> {
    const own = this.entryPath(path);
    if (!this.nodes.has(own)) throw new FileSystemError('not_found', path);
    const keys = this.subtree(own);
    if (keys.length > 1 && !options.recursive) {
      throw new FileSystemError('not_empty', path);
    }
    for (const key of keys) this.nodes.delete(key);
  }

  async realPath(path: string): Promise<string> {
    const real = this.resolve(path);
    if (!this.nodes.has(real)) throw new FileSystemError('not_found', path);
    return real;
  }

  /** Follows links in the parent folders but not the last part itself. */
  private entryPath(path: string): string {
    const own = normalize(path);
    return posix.join(this.resolve(posix.dirname(own)), posix.basename(own));
  }

  /** Fails before anything is moved, as a real disk would. */
  private checkRename(moving: Node, source: string, target: string): void {
    if (target.startsWith(`${source}/`)) {
      throw new FileSystemError('invalid_move', target);
    }
    for (let up = posix.dirname(target); up !== '/'; up = posix.dirname(up)) {
      const kind = this.nodes.get(up)?.kind;
      if (kind && kind !== 'directory') throw new FileSystemError('not_directory', up);
    }
    const existing = this.nodes.get(target);
    if (!existing) return;
    if (moving.kind === 'directory') {
      if (existing.kind !== 'directory') {
        throw new FileSystemError('not_directory', target);
      }
      if (this.subtree(target).length > 1) {
        throw new FileSystemError('not_empty', target);
      }
    } else if (existing.kind === 'directory') {
      throw new FileSystemError('is_directory', target);
    }
  }

  private subtree(root: string): string[] {
    return [...this.nodes.keys()].filter(
      (key) => key === root || key.startsWith(`${root}/`),
    );
  }

  /** Follows links segment by segment; missing parts are kept as written. */
  private resolve(path: string, depth = 0): string {
    let current = '/';
    for (const part of normalize(path).split('/').filter(Boolean)) {
      current = posix.join(current, part);
      const node = this.nodes.get(current);
      if (node?.kind === 'link') {
        if (depth > 20) throw new FileSystemError('not_found', path);
        const target = posix.resolve(posix.dirname(current), node.target);
        current = this.resolve(target, depth + 1);
      }
    }
    return current;
  }

  private put(path: string, node: Node): void {
    const parent = posix.dirname(path);
    if (parent !== path) {
      const existing = this.nodes.get(parent);
      if (existing && existing.kind !== 'directory') {
        throw new FileSystemError('not_directory', parent);
      }
      if (!existing) this.put(parent, { kind: 'directory' });
    }
    this.nodes.set(path, node);
  }
}
