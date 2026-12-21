/**
 * The fallback for projects too big to snapshot: a copy, in memory, of each file
 * Karigar is about to change. It covers those files only.
 */
import { posix, win32 } from 'node:path';
import { CheckpointError } from '../errors';
import type { ApprovalPort, FileSystemPort } from '../ports';
import { confine } from '../safety/confinement';
import type { RestoreResult } from './restore';

const MAX_BYTES = 300 * 1024 * 1024;
export const JOURNAL_ID = /^journal-\d+$/;

/** `null`: the file did not exist. */
type Copy = Uint8Array | null;

interface Mark {
  id: string;
  files: Map<string, Copy>;
  /** Something ran that may have changed files nobody kept a copy of. */
  outside: boolean;
}

export interface JournalOptions {
  fs: FileSystemPort;
  root: string;
  platform?: NodeJS.Platform;
  maxBytes?: number;
}

/** Windows may write the drive letter in either case. */
export function relativeName(root: string, path: string, platform: NodeJS.Platform) {
  const relative = platform === 'win32' ? win32.relative : posix.relative;
  return relative(root, path).replaceAll('\\', '/');
}

const same = (a: Copy, b: Copy) =>
  a === null || b === null
    ? a === b
    : a.length === b.length && a.every((byte, i) => byte === b[i]);

export class Journal {
  private marks: Mark[] = [];
  private bytes = 0;
  private made = 0;

  constructor(private readonly options: JournalOptions) {}

  mark(outside = false): string {
    const id = `journal-${++this.made}`;
    this.marks.push({ id, files: new Map(), outside });
    return id;
  }

  /** Call before changing a file. */
  async keep(path: string): Promise<void> {
    const last = this.marks.at(-1);
    if (!last || last.files.has(path)) return;
    const copy = await this.read(path);
    last.files.set(path, copy);
    this.bytes += copy?.length ?? 0;
    const limit = this.options.maxBytes ?? MAX_BYTES;
    while (this.bytes > limit && this.marks.length > 1) {
      const old = this.marks.shift()!;
      for (const file of old.files.values()) this.bytes -= file?.length ?? 0;
    }
  }

  outsideSince(id: string): boolean {
    const from = this.marks.findIndex((mark) => mark.id === id);
    return from >= 0 && this.marks.slice(from).some((mark) => mark.outside);
  }

  async changedSince(id: string): Promise<boolean> {
    for (const [path, copy] of this.originals(id)) {
      if (!same(copy, await this.read(path))) return true;
    }
    return false;
  }

  async restore(
    id: string,
    { approval, signal }: { approval: ApprovalPort; signal?: AbortSignal },
  ): Promise<RestoreResult> {
    const originals = this.originals(id);
    const safetyId = this.mark();
    const result: RestoreResult = { restored: [], deleted: [], kept: [], safetyId };
    const added: { path: string; before: Copy }[] = [];
    for (const [path, copy] of originals) {
      const now = await this.read(path);
      if (same(copy, now)) continue;
      await this.keep(path);
      if (copy === null) added.push({ path, before: now });
      // One file that cannot be written must not stop the others.
      else if (await this.write(path, copy)) result.restored.push(this.name(path));
      else result.kept.push(this.name(path));
    }
    if (added.length) await this.remove(added, approval, result, signal);
    return result;
  }

  private async write(path: string, data: Uint8Array): Promise<boolean> {
    if (!(await this.inside(path))) return false;
    try {
      await this.options.fs.writeFile(path, data);
      return true;
    } catch {
      return false;
    }
  }

  private async remove(
    added: { path: string; before: Copy }[],
    approval: ApprovalPort,
    result: RestoreResult,
    signal?: AbortSignal,
  ): Promise<void> {
    const paths = added.map(({ path }) => this.name(path));
    const reason = 'These files were added after the point you are going back to.';
    const { approved } = await approval.request(
      { kind: 'delete', paths, reason },
      signal,
    );
    for (const { path, before } of added) {
      // Deciding takes time: what was typed meanwhile is in no copy.
      const untouched = approved && same(before, await this.read(path));
      if (untouched && (await this.delete(path))) result.deleted.push(this.name(path));
      else result.kept.push(this.name(path));
    }
  }

  private async delete(path: string): Promise<boolean> {
    if (!(await this.inside(path))) return false;
    try {
      await this.options.fs.delete(path);
      return true;
    } catch {
      return false;
    }
  }

  /** The oldest copy of each file from that point on. */
  private originals(id: string): Map<string, Copy> {
    const from = this.marks.findIndex((mark) => mark.id === id);
    if (from < 0) throw new CheckpointError('unknown_snapshot');
    const found = new Map<string, Copy>();
    for (const mark of this.marks.slice(from)) {
      for (const [path, copy] of mark.files) {
        if (!found.has(path)) found.set(path, copy);
      }
    }
    return found;
  }

  private async read(path: string): Promise<Copy> {
    const info = await this.options.fs.stat(path);
    return info?.type === 'file' ? this.options.fs.readFile(path) : null;
  }

  private name(path: string): string {
    const { root, platform = process.platform } = this.options;
    return relativeName(root, path, platform);
  }

  /** A folder swapped for a link since then must not send the write elsewhere. */
  private async inside(path: string): Promise<boolean> {
    const { fs, root, platform } = this.options;
    try {
      const found = await confine(fs, root, path, { platform });
      // A difference means a link is on the way now.
      const fold = (name: string) => (platform === 'win32' ? name.toLowerCase() : name);
      return fold(found.requested) === fold(found.relative);
    } catch {
      return false;
    }
  }
}
