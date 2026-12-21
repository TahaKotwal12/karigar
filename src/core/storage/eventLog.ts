/**
 * An append-only JSONL file: one event per line. A crash can only damage the line
 * being written, and the reader skips a line it cannot read.
 */
import { posix } from 'node:path';
import { FileSystemError, type Redact } from '../errors';
import type { FileSystemPort } from '../ports';
import { redact as defaultRedact } from '../safety/redact';
import type { AgentEvent } from '../types';
import { redactEvent } from './redactEvent';
import type { Replayer } from './replay';

const MAX_BYTES = 5 * 1024 * 1024;
const OLD_FILES = 5;
/** Streamed text is joined first; this bounds what a crash can lose. */
const MAX_HELD = 64 * 1024;

const current = (folder: string) => posix.join(folder, 'events.jsonl');
const old = (folder: string, n: number) => posix.join(folder, `events.${n}.jsonl`);

type Delta = Extract<AgentEvent, { type: 'text_delta' | 'reasoning_delta' }>;

export interface LogOptions {
  redact?: Redact;
  maxBytes?: number;
  /** Told once when saving fails; the task carries on. */
  onError?: (error: unknown) => void;
}

export class EventLog {
  private queue: Promise<void> = Promise.resolve();
  private held?: Delta;
  private size?: number;
  /** Bytes at the start of the file that repeat the conversation. */
  private header = 0;
  private failed = false;
  private damaged = false;

  constructor(
    private readonly fs: FileSystemPort,
    private readonly folder: string,
    private readonly replay: Replayer,
    private readonly options: LogOptions = {},
  ) {}

  write(event: AgentEvent): void {
    if (event.type !== 'text_delta' && event.type !== 'reasoning_delta') {
      this.release();
      this.enqueue(event);
      return;
    }
    // A secret split between two pieces would slip past the redactor.
    const { held } = this;
    if (held?.type === event.type && held.messageId === event.messageId) {
      this.held = { ...held, text: held.text + event.text };
    } else {
      this.release();
      this.held = event;
    }
    if (this.held && this.held.text.length > MAX_HELD) this.release();
  }

  /** Resolves when everything written so far is on disk. Never rejects. */
  flush(): Promise<void> {
    this.release();
    return this.queue;
  }

  private release(): void {
    if (this.held) this.enqueue(this.held);
    this.held = undefined;
  }

  private enqueue(event: AgentEvent): void {
    // Turned to text now: the objects may change before the disk is ready.
    const clean = redactEvent(event, this.options.redact ?? defaultRedact);
    const line = `${JSON.stringify(clean)}\n`;
    this.queue = this.queue.then(async () => {
      try {
        await this.append(line);
      } catch (error) {
        // The next write repeats everything, so nothing stays missing.
        this.damaged = true;
        this.size = undefined;
        this.report(error);
      }
      this.replay.apply(JSON.parse(line) as AgentEvent);
    });
  }

  private report(error: unknown): void {
    if (this.failed) return;
    this.failed = true;
    try {
      this.options.onError?.(error);
    } catch {
      // Saving must never be the reason a task fails.
    }
  }

  private async append(line: string): Promise<void> {
    const path = current(this.folder);
    let text = line;
    if (this.size === undefined) {
      const data = await readIfThere(this.fs, path);
      this.size = data?.length ?? 0;
      // Start on a fresh line after one that a crash left unfinished.
      if (data?.length && data.at(-1) !== 10) text = `\n${line}`;
    }
    if (this.damaged)
      text = `${text.startsWith('\n') ? '\n' : ''}${this.snapshot()}${line}`;
    const bytes = new TextEncoder().encode(text);
    const max = this.options.maxBytes ?? MAX_BYTES;
    // The second test stops a huge conversation from rotating on every line.
    if (this.size + bytes.length > max && this.size - this.header >= max / 2) {
      await this.rotate();
    }
    await this.fs.appendFile(path, bytes);
    this.size += bytes.length;
    this.damaged = false;
  }

  private snapshot(): string {
    const redact = this.options.redact ?? defaultRedact;
    return this.replay
      .snapshot()
      .map((event) => `${JSON.stringify(redactEvent(event, redact))}\n`)
      .join('');
  }

  /** The new file starts with the whole conversation, so old ones can be dropped. */
  private async rotate(): Promise<void> {
    for (let n = OLD_FILES - 1; n >= 1; n--) {
      if (await this.fs.stat(old(this.folder, n))) {
        await this.fs.rename(old(this.folder, n), old(this.folder, n + 1));
      }
    }
    await this.fs.rename(current(this.folder), old(this.folder, 1));
    const bytes = new TextEncoder().encode(this.snapshot());
    await this.fs.appendFile(current(this.folder), bytes);
    this.size = bytes.length;
    this.header = bytes.length;
  }
}

async function readIfThere(
  fs: FileSystemPort,
  path: string,
): Promise<Uint8Array | undefined> {
  try {
    return await fs.readFile(path);
  } catch (error) {
    if (error instanceof FileSystemError && error.code === 'not_found') return undefined;
    throw error;
  }
}

function parseLine(line: string): AgentEvent | undefined {
  try {
    const value = JSON.parse(line) as { type?: unknown } | null;
    return typeof value?.type === 'string' ? (value as AgentEvent) : undefined;
  } catch {
    return undefined;
  }
}

/** Every readable event, oldest first. */
export async function readEvents(
  fs: FileSystemPort,
  folder: string,
): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  const older = Array.from({ length: OLD_FILES }, (_, i) => old(folder, OLD_FILES - i));
  for (const path of [...older, current(folder)]) {
    const data = await readIfThere(fs, path);
    if (!data) continue;
    for (const line of new TextDecoder().decode(data).split('\n')) {
      const event = parseLine(line);
      if (event) events.push(event);
    }
  }
  return events;
}
