// Problems found in review.
import { describe, expect, it } from 'vitest';
import { EventLog, readEvents } from '../../../src/core/storage/eventLog';
import { repair, Replayer } from '../../../src/core/storage/replay';
import { SessionStore } from '../../../src/core/storage/sessions';
import type { AgentEvent, Message, MeterSnapshot } from '../../../src/core/types';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';
import { call, done, world } from '../agent/loopSetup';

const info = { root: '/ws', mode: 'act' as const, model: 'fake-model' };
const message = (text: string): Message => ({
  role: 'user',
  content: [{ type: 'text', text }],
});
const history = (from: number, text: string): AgentEvent => ({
  type: 'history',
  from,
  messages: [message(text)],
});
const replayed = async (fs: InMemoryFileSystem, folder = '/s') => {
  const replay = new Replayer();
  for (const event of await readEvents(fs, folder)) replay.apply(event);
  return replay.state();
};
const total = { in: 9, out: 1, estimated: false };
const meter: MeterSnapshot = { total, run: total, spentUsd: 2 };

describe('a failing disk', () => {
  it('never makes a run fail, and later saves still work', async () => {
    const fs = new InMemoryFileSystem();
    const store = new SessionStore(fs, '/store');
    const handle = await store.create(info);
    const rename = fs.rename.bind(fs);
    fs.rename = async () => {
      throw new Error('locked');
    };
    const w = world([done(), done()], { options: { log: handle.log } });
    expect(await w.run('a')).toMatchObject({ status: 'completed' });
    fs.rename = rename;
    await w.run('b');
    expect((await store.list())[0]?.title).toBe('a');
  });

  it('writes the conversation again after a lost or half written line', async () => {
    const fs = new InMemoryFileSystem();
    const log = new EventLog(fs, '/s', new Replayer(), {
      onError: () => {
        throw new Error('the reporter is broken too');
      },
    });
    log.write(history(0, 'one'));
    await log.flush();
    const append = fs.appendFile.bind(fs);
    fs.appendFile = async (path, data) => {
      await append(path, data.slice(0, 10));
      throw new Error('disk full');
    };
    log.write(history(1, 'two'));
    await log.flush();
    fs.appendFile = append;
    log.write(history(2, 'three'));
    await log.flush();
    expect((await replayed(fs)).messages).toEqual(['one', 'two', 'three'].map(message));
  });
});

describe('rotation', () => {
  it('carries the budget and the state of the run along', async () => {
    const fs = new InMemoryFileSystem();
    const log = new EventLog(fs, '/s', new Replayer(), { maxBytes: 300 });
    log.write({ type: 'run_started' });
    log.write({ type: 'usage', usage: { in: 9, out: 1 }, meter });
    for (let i = 0; i < 60; i++) log.write(history(i, 'x'.repeat(100)));
    await log.flush();
    const state = await replayed(fs);
    expect(state).toMatchObject({ usage: meter, interrupted: true });
    expect(state.messages).toHaveLength(60);
  });

  it('does not rotate on every line when the conversation itself is huge', async () => {
    const fs = new InMemoryFileSystem();
    const log = new EventLog(fs, '/s', new Replayer(), { maxBytes: 1000 });
    log.write(history(0, 'x'.repeat(2000)));
    for (let i = 0; i < 4; i++) log.write({ type: 'warning', message: 'w' });
    await log.flush();
    expect(await fs.stat('/s/events.2.jsonl')).toBeUndefined();
  });
});

describe('closing and opening', () => {
  it('writes nothing for a deleted session', async () => {
    const fs = new InMemoryFileSystem();
    const store = new SessionStore(fs, '/store');
    const handle = await store.create(info);
    await store.delete(handle.id);
    handle.log.write({ type: 'run_finished', status: 'completed' });
    await handle.log.flush();
    expect(await fs.stat(`/store/sessions/${handle.id}`)).toBeUndefined();
  });

  it('gives two quick opens the same log', async () => {
    const fs = new InMemoryFileSystem();
    const { id } = await new SessionStore(fs, '/store').create(info);
    const store = new SessionStore(fs, '/store');
    const [a, b] = await Promise.all([store.open(id), store.open(id)]);
    expect(a.log).toBe(b.log);
  });

  it('ignores a folder that claims to be another session', async () => {
    const fs = new InMemoryFileSystem();
    const store = new SessionStore(fs, '/store');
    const { id } = await store.create(info);
    const other = `${id.slice(0, -1)}${id.endsWith('0') ? '1' : '0'}`;
    await fs.writeFile(
      `/store/sessions/${other}/meta.json`,
      await fs.readFile(`/store/sessions/${id}/meta.json`),
    );
    expect((await store.list()).map((s) => s.id)).toEqual([id]);
  });

  it('keeps the budget after resuming a question', async () => {
    const fs = new InMemoryFileSystem();
    const handle = await new SessionStore(fs, '/store').create(info);
    const budget = { maxTokensPerRun: 100, maxCostUsdPerRun: 0 };
    const first = world(
      [
        [
          call('ask_followup_question', { question: '?' }),
          { type: 'usage', in: 200, out: 0 },
        ],
      ],
      { options: { log: handle.log, budget } },
    );
    await first.run('go');
    const { state } = await new SessionStore(fs, '/store').open(handle.id);
    const second = world([], { options: { resume: state, budget } });
    expect(second.session.messages).toEqual(first.session.messages);
    expect(await second.run('yes')).toMatchObject({ reason: 'budget' });
  });
});

describe('sensitive files', () => {
  it('records a write that finished after the run was stopped', async () => {
    const events: AgentEvent[] = [];
    const log = { write: (e: AgentEvent) => events.push(e), flush: async () => {} };
    const w = world([done()], { options: { log } });
    if (w.session.tools.session) w.session.tools.session.sensitiveWritten = true;
    await w.run('go');
    expect(events.filter((e) => e.type === 'sensitive_written')).toHaveLength(1);
  });
});

describe('repair', () => {
  it('pairs calls with the reply right after them, even when ids repeat', () => {
    const asked: Message = {
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'call_0', name: 'x', input: {} }],
    };
    const answer: Message = {
      role: 'user',
      content: [
        { type: 'tool_result', toolUseId: 'call_0', content: 'ok', isError: false },
      ],
    };
    const fixed = repair([message('go'), asked, answer, asked]);
    expect(fixed).toHaveLength(5);
    expect(fixed[4]?.content[0]).toMatchObject({ toolUseId: 'call_0', isError: true });
  });
});
