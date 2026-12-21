import { describe, expect, it } from 'vitest';
import { EventLog, readEvents } from '../../../src/core/storage/eventLog';
import { Replayer } from '../../../src/core/storage/replay';
import { SessionStore } from '../../../src/core/storage/sessions';
import type { AgentEvent, Message } from '../../../src/core/types';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';
import { call, done, say, world } from '../agent/loopSetup';

const encode = (text: string) => new TextEncoder().encode(text);
const warning = (message: string): AgentEvent => ({ type: 'warning', message });
const KEY = 'sk-abcdefghijklmnopqrstuvwx';

const log = (fs: InMemoryFileSystem, extra: { maxBytes?: number } = {}) =>
  new EventLog(fs, '/s', new Replayer(), extra);

const text = async (fs: InMemoryFileSystem, path = '/s/events.jsonl') =>
  new TextDecoder().decode(await fs.readFile(path));

const info = { root: '/ws', mode: 'act' as const, model: 'fake-model' };

/** A session whose events go into a store, as the extension will do it. */
async function stored(
  turns: Parameters<typeof world>[0],
  extra: Parameters<typeof world>[1] = {},
) {
  const fs = new InMemoryFileSystem();
  const store = new SessionStore(fs, '/store');
  const handle = await store.create(info);
  const w = world(turns, { ...extra, options: { ...extra.options, log: handle.log } });
  return { fs, store, handle, w };
}

/** What a new window would see: a fresh store reading the same disk. */
const reopen = (fs: InMemoryFileSystem, id: string) =>
  new SessionStore(fs, '/store').open(id);

describe('EventLog', () => {
  it('writes one event per line, in order', async () => {
    const fs = new InMemoryFileSystem();
    const events = log(fs);
    events.write(warning('a\nb'));
    events.write(warning('c'));
    await events.flush();
    expect((await text(fs)).split('\n')).toHaveLength(3);
    expect(await readEvents(fs, '/s')).toEqual([warning('a\nb'), warning('c')]);
  });

  it('skips a torn last line and keeps appending after it', async () => {
    const fs = new InMemoryFileSystem();
    await fs.writeFile(
      '/s/events.jsonl',
      encode('{"type":"warning","message":"ok"}\n{"type":"warn'),
    );
    expect(await readEvents(fs, '/s')).toEqual([warning('ok')]);
    const events = log(fs);
    events.write(warning('next'));
    await events.flush();
    expect(await readEvents(fs, '/s')).toEqual([warning('ok'), warning('next')]);
  });

  it('hides secrets, also one split between two pieces of text', async () => {
    const fs = new InMemoryFileSystem();
    const events = log(fs);
    const delta = (piece: string): AgentEvent => ({
      type: 'text_delta',
      messageId: 'm',
      text: piece,
    });
    events.write(delta(`my key is ${KEY.slice(0, 9)}`));
    events.write(delta(KEY.slice(9)));
    events.write({
      type: 'tool_requested',
      call: { id: '1', name: 'x', input: { KEY } },
    });
    await events.flush();
    const saved = await text(fs);
    expect(saved).not.toContain(KEY.slice(3, 15));
    expect(saved).toContain('[redacted]');
  });

  it("keeps a provider's signature unchanged unless its text was redacted", async () => {
    const fs = new InMemoryFileSystem();
    const events = log(fs);
    const providerData = { signature: `eyJ${'a'.repeat(20)}.${'b'.repeat(20)}.c` };
    const reasoning = (words: string) => ({
      role: 'assistant' as const,
      content: [{ type: 'reasoning' as const, text: words, providerData }],
    });
    events.write({
      type: 'history',
      from: 0,
      messages: [reasoning('fine'), reasoning(KEY)],
    });
    await events.flush();
    const [event] = await readEvents(fs, '/s');
    const [first, second] = (event as { messages: Message[] }).messages;
    expect(first?.content[0]).toMatchObject({ providerData });
    expect(second?.content[0]).not.toHaveProperty('providerData');
  });

  it('rotates big logs and can still rebuild the conversation', async () => {
    const fs = new InMemoryFileSystem();
    const events = log(fs, { maxBytes: 400 });
    const messages: Message[] = [];
    for (let i = 0; i < 30; i++) {
      const role = i % 2 ? 'assistant' : 'user';
      messages.push({ role, content: [{ type: 'text', text: `message ${i}` }] });
      events.write({ type: 'history', from: i, messages: [messages[i] as Message] });
    }
    await events.flush();
    expect(await fs.stat('/s/events.5.jsonl')).toBeDefined();
    expect(await fs.stat('/s/events.6.jsonl')).toBeUndefined();
    const replay = new Replayer();
    for (const event of await readEvents(fs, '/s')) replay.apply(event);
    expect(replay.state().messages).toEqual(messages);
  });

  it('reports a failing disk once and does not throw', async () => {
    const fs = new InMemoryFileSystem();
    fs.appendFile = async () => {
      throw new Error('disk full');
    };
    const problems: unknown[] = [];
    const events = new EventLog(fs, '/s', new Replayer(), {
      onError: (error) => problems.push(error),
    });
    events.write(warning('a'));
    events.write(warning('b'));
    await events.flush();
    expect(problems).toHaveLength(1);
  });
});

describe('SessionStore', () => {
  it('creates, lists and deletes sessions', async () => {
    const fs = new InMemoryFileSystem();
    let time = 1000;
    const store = new SessionStore(fs, '/store', { now: () => time });
    const first = await store.create({ ...info, title: `old ${KEY}` });
    time = 2000;
    const second = await store.create(info);
    second.log.write({ type: 'message_start', messageId: 'm', role: 'user' });
    second.log.write({ type: 'text_delta', messageId: 'm', text: 'Fix the bug\nplease' });
    second.log.write({ type: 'run_finished', status: 'completed' });
    await second.log.flush();

    const list = await store.list();
    expect(list.map((s) => s.id)).toEqual([second.id, first.id]);
    expect(list[0]?.title).toBe('Fix the bug please');
    expect(list[1]?.title).toBe('old [redacted]');

    await store.delete(first.id);
    expect(await store.list()).toHaveLength(1);
  });

  it('refuses ids that could point elsewhere', async () => {
    const store = new SessionStore(new InMemoryFileSystem(), '/store');
    await expect(store.delete('../..')).rejects.toThrow();
    await expect(store.open('a/b')).rejects.toThrow();
  });

  it('rebuilds the same conversation and usage as the live one', async () => {
    const { fs, handle, w } = await stored(
      [
        [say('Looking. '), call('read_file', { path: 'a.ts' })],
        [say('Hm.')],
        [...done(), { type: 'usage', in: 5, out: 2 }],
      ],
      { files: { 'a.ts': 'const a = 1;', 'KARIGAR.md': 'rule' } },
    );
    await w.run('explain @a.ts');

    const { state } = await reopen(fs, handle.id);

    expect(state.messages).toEqual(w.session.messages);
    expect(state.usage?.total).toEqual(w.session.usage);
    expect(state.interrupted).toBe(false);
  });

  it('resumes with the same message history', async () => {
    const first = await stored([[call('ask_followup_question', { question: 'Which?' })]]);
    await first.w.run('go');

    const { state, log: again } = await reopen(first.fs, first.handle.id);
    expect(state.waiting).toBe(true);
    const second = world([done()], { options: { log: again, resume: state } });
    await second.run('the first one');

    const sent = second.provider.requests[0]?.messages;
    expect(sent?.slice(0, 2)).toEqual(first.w.session.messages.slice(0, 2));
    expect(JSON.stringify(sent?.at(-1))).toContain('the first one');
    const after = await reopen(first.fs, first.handle.id);
    expect(after.state.messages).toEqual(second.session.messages);
  });

  it('marks a run cut short and answers the call it was in', async () => {
    const { fs, handle, w } = await stored(
      [[call('write_file', { path: 'a', content: 'x' })]],
      { decisions: ['pending'] },
    );
    const controller = new AbortController();
    void w.run('go', controller.signal);
    // The window "crashes" while the approval is open.
    await new Promise((resolve) => setTimeout(resolve, 20));

    const { state } = await reopen(fs, handle.id);

    expect(state.interrupted).toBe(true);
    expect(state.sensitiveWritten).toBe(true);
    const resumed = world([], { options: { resume: state } }).session.messages;
    expect(resumed.at(-1)?.content.at(-1)).toMatchObject({
      type: 'tool_result',
      isError: true,
    });
    const events = await readEvents(fs, `/store/sessions/${handle.id}`);
    expect(events.at(-1)).toEqual({ type: 'run_finished', status: 'interrupted' });
    controller.abort();
  });

  it('does not call a run in this window interrupted', async () => {
    const { store, handle, w } = await stored([[{ type: 'delay', ms: 100 }, ...done()]]);
    const running = w.run('go');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await store.open(handle.id)).state.interrupted).toBe(false);
    await running;
  });

  it('keeps secrets out of the whole session folder', async () => {
    const { fs, handle, w } = await stored(
      [[call('read_file', { path: 'a.ts' })], done(`used ${KEY}`)],
      { files: { 'a.ts': `const key = "${KEY}";` } },
    );
    await w.run(`my key ${KEY}`);
    const folder = `/store/sessions/${handle.id}`;
    expect(await text(fs, `${folder}/events.jsonl`)).not.toContain(KEY);
    expect(await text(fs, `${folder}/meta.json`)).not.toContain(KEY);
  });
});
