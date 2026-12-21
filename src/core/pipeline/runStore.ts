/**
 * Where a pipeline run lives on disk: one folder per run with `state.json` (the
 * run as of the last finished step) and `events.jsonl` (every event, appended).
 * state.json is replaced in one move, so a crash leaves the old one or the new
 * one, never half of each.
 */
import { posix } from 'node:path';
import { hideRun } from './hideRun';
import { redact } from '../safety/redact';
import { FileSystemError, PipelineStateError, type Redact } from '../errors';
import { createIdGenerator } from '../ids';
import type { FileSystemPort } from '../ports';
import { EventLog, readEvents } from '../storage/eventLog';
import { Replayer } from '../storage/replay';
import type { AgentEvent } from '../types';
import { reportSchema, type ProofReport } from './reportSchema';
import { STATE_VERSION, parseRun, stateFileSchema } from './runSchema';
import type { Run } from './types';

const ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const MAX_STATE_BYTES = 5 * 1024 * 1024;

export interface RunStoreOptions {
  now?: () => number;
  redact?: Redact;
  /** Told once when saving the event log fails; the run carries on. */
  onError?: (error: unknown) => void;
  /** Told after each run is written to disk, so a screen can follow it. */
  onSaved?: (run: Run) => void;
}

export interface OpenRun {
  run: Run;
  /** Writes each event to events.jsonl. */
  events: { write(event: AgentEvent): void; flush(): Promise<void> };
}

export class RunStore {
  private readonly folder: string;
  /** One save at a time per run, in the order asked. */
  private readonly saving = new Map<string, Promise<void>>();
  private readonly nextId: () => string;

  constructor(
    private readonly fs: FileSystemPort,
    storage: string,
    private readonly options: RunStoreOptions = {},
  ) {
    this.folder = posix.join(storage.replaceAll('\\', '/'), 'runs');
    this.nextId = createIdGenerator(options.now ? { now: options.now } : {});
  }

  private path(id: string): string {
    // The id becomes part of a path, so only our own kind of id is accepted.
    if (!ID.test(id)) throw new PipelineStateError('unknown_run');
    return posix.join(this.folder, id);
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  /** A new run in `planning`, saved before it is returned. */
  async create(requirement: string): Promise<OpenRun> {
    const run: Run = {
      id: this.nextId(),
      requirement,
      status: 'planning',
      warnings: [],
      checkpoints: [],
      startedAt: this.now(),
    };
    await this.fs.createDirectory(this.path(run.id));
    await this.save(run);
    return { run, events: this.eventsFor(run.id) };
  }

  /** Replaces state.json. Call it after every step. */
  async save(run: Run): Promise<void> {
    const path = this.path(run.id);
    // What cannot be read back must not be written: it would lose the run.
    // Keys are blacked out on disk, as in saved chats. The run in memory keeps them.
    const hide = this.options.redact ?? redact;
    const file = { version: STATE_VERSION, run: hideRun(run, hide) };
    if (!stateFileSchema.safeParse(file).success) {
      throw new PipelineStateError('invalid_run');
    }
    const previous = this.saving.get(run.id) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(() => this.write(path, file));
    this.saving.set(run.id, next);
    try {
      await next;
    } finally {
      if (this.saving.get(run.id) === next) this.saving.delete(run.id);
    }
    this.options.onSaved?.(run);
  }

  private write(path: string, file: unknown): Promise<void> {
    return this.put(path, 'state.json', `${JSON.stringify(file, null, 2)}\n`);
  }

  /** Writes a file of the run in one move: a crash leaves the old one or the new one. */
  private async put(path: string, name: string, text: string): Promise<void> {
    const bytes = new TextEncoder().encode(text);
    // An id, not the time: two windows saving in the same millisecond must not share a file.
    const stem = name.replace(/.[^.]+$/, '');
    const temp = posix.join(path, `${stem}.${this.nextId()}.tmp`);
    try {
      await this.fs.writeFile(temp, bytes);
      await this.fs.rename(temp, posix.join(path, name));
    } catch (error) {
      await this.fs.delete(temp).catch(() => undefined);
      throw error;
    }
  }

  /** Saves report.json and report.md next to the run, replacing older ones. */
  async saveReport(id: string, report: ProofReport, markdown: string): Promise<void> {
    const path = this.path(id);
    await this.put(path, 'report.json', `${JSON.stringify(report, null, 2)}\n`);
    await this.put(path, 'report.md', markdown);
  }

  /** The saved report of a run, or undefined when there is none or it cannot be read. */
  async report(id: string): Promise<ProofReport | undefined> {
    const file = posix.join(this.path(id), 'report.json');
    try {
      if (!(await this.fs.stat(file))) return undefined;
      const text = new TextDecoder().decode(await this.fs.readFile(file));
      return reportSchema.safeParse(JSON.parse(text)).data;
    } catch {
      return undefined;
    }
  }

  /** True when report.json is there (even if it cannot be read). */
  async hasReportFile(id: string): Promise<boolean> {
    return !!(await this.fs.stat(posix.join(this.path(id), 'report.json')));
  }

  /** Where report.md lives (it may not exist yet). */
  reportPath(id: string): string {
    return posix.join(this.path(id), 'report.md');
  }

  /** The run as last saved. A missing or damaged file gives a plain-words error. */
  async load(id: string): Promise<OpenRun> {
    const path = this.path(id);
    const file = posix.join(path, 'state.json');
    let data: Uint8Array;
    try {
      const info = await this.fs.stat(file);
      if (!info) throw new PipelineStateError('unknown_run');
      if (info.size > MAX_STATE_BYTES) throw new PipelineStateError('damaged_run');
      data = await this.fs.readFile(file);
    } catch (error) {
      if (error instanceof FileSystemError) throw new PipelineStateError('unknown_run');
      throw error;
    }
    let value: unknown;
    try {
      value = JSON.parse(new TextDecoder().decode(data));
    } catch (error) {
      throw new PipelineStateError('damaged_run', { cause: error });
    }
    const run = parseRun(value);
    if (!run || run.id !== id) throw new PipelineStateError('damaged_run');
    return { run, events: this.eventsFor(id) };
  }

  /** Newest first. A folder that cannot be read as a run is left out. */
  async list(): Promise<Run[]> {
    if (!(await this.fs.stat(this.folder))) return [];
    const found: Run[] = [];
    for (const { name } of await this.fs.readDirectory(this.folder)) {
      if (!ID.test(name)) continue;
      try {
        found.push((await this.load(name)).run);
      } catch (error) {
        if (!(error instanceof PipelineStateError)) throw error;
      }
    }
    return found.sort((a, b) => b.startedAt - a.startedAt || (a.id < b.id ? 1 : -1));
  }

  /** Every readable event of a run, oldest first. A damaged line is skipped. */
  events(id: string): Promise<AgentEvent[]> {
    return readEvents(this.fs, this.path(id));
  }

  private eventsFor(id: string): OpenRun['events'] {
    const { redact, onError } = this.options;
    const log = new EventLog(this.fs, this.path(id), new Replayer(), {
      ...(redact && { redact }),
      ...(onError && { onError }),
    });
    return { write: (event) => log.write(event), flush: () => log.flush() };
  }
}
