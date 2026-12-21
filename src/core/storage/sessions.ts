/** Saved chats: one folder each in the extension's storage. */
import { posix } from 'node:path';
import * as z from 'zod';
import { FileSystemError } from '../errors';
import { newId } from '../ids';
import type { FileSystemPort } from '../ports';
import { redact as defaultRedact } from '../safety/redact';
import type { AgentEvent } from '../types';
import { EventLog, readEvents, type LogOptions } from './eventLog';
import { Replayer, type SessionState } from './replay';

const ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const TITLE_LENGTH = 80;

const metaSchema = z.object({
  id: z.string().regex(ID),
  title: z.string(),
  root: z.string(),
  mode: z.enum(['act', 'ask']),
  model: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type SessionMeta = z.infer<typeof metaSchema>;

export type NewSession = Pick<SessionMeta, 'root' | 'mode' | 'model'> & {
  title?: string;
};

export interface SessionLog {
  write(event: AgentEvent): void;
  flush(): Promise<void>;
}

export interface OpenSession {
  id: string;
  log: SessionLog;
  state: SessionState;
}

interface Live {
  log: SessionLog;
  replay: Replayer;
  /** After this the log ignores everything, so a deleted chat stays deleted. */
  stop(): Promise<void>;
}

export interface StoreOptions extends LogOptions {
  now?: () => number;
}

export class SessionStore {
  private readonly folder: string;
  /** Logs in use in this window: their runs are alive, not interrupted. */
  private readonly live = new Map<string, Live>();
  private readonly opening = new Map<string, Promise<OpenSession>>();

  constructor(
    private readonly fs: FileSystemPort,
    storage: string,
    private readonly options: StoreOptions = {},
  ) {
    this.folder = posix.join(storage.replaceAll('\\', '/'), 'sessions');
  }

  private path(id: string): string {
    if (!ID.test(id)) throw new FileSystemError('not_found', 'session');
    return posix.join(this.folder, id);
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  async create(session: NewSession): Promise<OpenSession> {
    const id = newId();
    const time = this.now();
    const title = this.title(session.title ?? '');
    const meta = { ...session, id, title, createdAt: time, updatedAt: time };
    await this.fs.createDirectory(this.path(id));
    await this.save(meta);
    const replay = new Replayer();
    return { id, log: this.attach(meta, replay), state: replay.state() };
  }

  /** Newest first. A damaged folder is left out. */
  async list(): Promise<SessionMeta[]> {
    if (!(await this.fs.stat(this.folder))) return [];
    const found: SessionMeta[] = [];
    for (const { name } of await this.fs.readDirectory(this.folder)) {
      const meta = ID.test(name) ? await this.meta(name) : undefined;
      if (meta) found.push(meta);
    }
    return found.sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : -1));
  }

  /** The transcript, for showing an old chat. */
  events(id: string): Promise<AgentEvent[]> {
    return readEvents(this.fs, this.path(id));
  }

  /** To carry a session on. A run that never ended is marked interrupted. */
  open(id: string): Promise<OpenSession> {
    let pending = this.opening.get(id);
    if (!pending) {
      pending = this.load(id).finally(() => this.opening.delete(id));
      this.opening.set(id, pending);
    }
    return pending;
  }

  private async load(id: string): Promise<OpenSession> {
    const running = this.live.get(id);
    if (running) {
      await running.log.flush();
      const state = { ...running.replay.state(), interrupted: false };
      return { id, log: running.log, state };
    }
    const meta = await this.meta(id);
    if (!meta) throw new FileSystemError('not_found', 'session');
    const replay = new Replayer();
    for (const event of await this.events(id)) replay.apply(event);
    const log = this.attach(meta, replay);
    const { interrupted } = replay.state();
    if (interrupted) {
      log.write({ type: 'run_finished', status: 'interrupted' });
      await log.flush();
    }
    return { id, log, state: { ...replay.state(), interrupted } };
  }

  /** Call when the chat is closed. */
  async close(id: string): Promise<void> {
    await this.live.get(id)?.stop();
    this.live.delete(id);
  }

  async delete(id: string): Promise<void> {
    const path = this.path(id);
    await this.close(id);
    await this.fs.delete(path, { recursive: true });
  }

  private title(text: string): string {
    const clean = (this.options.redact ?? defaultRedact)(text);
    return clean.replace(/\s+/g, ' ').trim().slice(0, TITLE_LENGTH);
  }

  private async meta(id: string): Promise<SessionMeta | undefined> {
    try {
      const data = await this.fs.readFile(posix.join(this.path(id), 'meta.json'));
      const meta = metaSchema.parse(JSON.parse(new TextDecoder().decode(data)));
      // A copied folder must not write into the session it was copied from.
      return meta.id === id ? meta : undefined;
    } catch {
      return undefined;
    }
  }

  private async save(meta: SessionMeta): Promise<void> {
    const path = posix.join(this.path(meta.id), 'meta.json');
    const data = new TextEncoder().encode(JSON.stringify(meta));
    await this.fs.writeFile(`${path}.tmp`, data);
    await this.fs.rename(`${path}.tmp`, path);
  }

  /** The event log, plus keeping the title and date of the list up to date. */
  private attach(meta: SessionMeta, replay: Replayer): SessionLog {
    const events = new EventLog(this.fs, this.path(meta.id), replay, this.options);
    let current = meta;
    let first: { messageId: string; text: string } | undefined;
    let saving: Promise<void> = Promise.resolve();
    const touch = () => {
      const title = current.title || this.title(first?.text ?? '');
      current = { ...current, title, updatedAt: this.now() };
      const next = current;
      saving = saving
        .then(() => this.save(next))
        // The list is only a convenience: failing to update it is not a failure.
        .catch(() => {});
    };
    let closed = false;
    const log: SessionLog = {
      write: (event) => {
        if (closed) return;
        events.write(event);
        if (event.type === 'message_start' && event.role === 'user') {
          first ??= { messageId: event.messageId, text: '' };
        } else if (event.type === 'text_delta' && event.messageId === first?.messageId) {
          first.text += event.text;
        } else if (event.type === 'run_finished' || event.type === 'run_waiting') {
          touch();
        } else if (event.type === 'history' && !current.title) {
          // So a chat that crashes in its first run still has a name.
          touch();
        }
      },
      flush: async () => {
        await events.flush();
        await saving;
      },
    };
    const stop = () => {
      closed = true;
      return log.flush();
    };
    this.live.set(meta.id, { log, replay, stop });
    return log;
  }
}
