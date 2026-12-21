import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '../../../src/core/types';
import type { HistoryPort, OpenedChat } from '../../../src/host/chatHistory';
import { ChatController, type Agent } from '../../../src/host/controller';
import type { ToWebview } from '../../../webview/src/protocol';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(options: ConstructorParameters<typeof ChatController>[1] = {}) {
  const sent: ToWebview[] = [];
  const controller = new ChatController(() => ({ run: async () => {} }), options);
  controller.attach((message) => sent.push(message));
  return { controller, sent };
}

const said = (id: string, role: 'user' | 'assistant', text: string): AgentEvent[] => [
  { type: 'message_start', messageId: id, role },
  { type: 'text_delta', messageId: id, text },
];

const notes = (sent: ToWebview[]) =>
  sent.flatMap((m) => (m.type === 'sessions' && m.note ? [m.note] : []));

describe('ChatController file search', () => {
  it('answers with the names, paired with the question', async () => {
    const { controller, sent } = setup({ files: async (q) => [`${q}.ts`] });

    controller.receive({ type: 'search_files', n: 7, query: 'app' });
    await settle();

    expect(sent).toContainEqual({ type: 'files', n: 7, files: ['app.ts'] });
  });

  it('says it failed, without details, when the search breaks', async () => {
    const { controller, sent } = setup({
      files: async () => {
        throw new Error('disk secret detail');
      },
    });

    controller.receive({ type: 'search_files', n: 1, query: 'a' });
    await settle();

    expect(sent).toContainEqual({ type: 'files', n: 1, files: [], failed: true });
    expect(JSON.stringify(sent)).not.toContain('secret detail');
  });

  it('refuses a query that is too long', async () => {
    const { controller, sent } = setup({ files: async () => ['x'] });

    controller.receive({ type: 'search_files', n: 1, query: 'a'.repeat(201) });
    await settle();

    expect(sent).toEqual([]);
  });

  it('leaves out a name the view would refuse, instead of losing the whole answer', async () => {
    const { controller, sent } = setup({
      files: async () => ['ok.ts', 'x'.repeat(501)],
    });

    controller.receive({ type: 'search_files', n: 1, query: 'o' });
    await settle();

    expect(sent).toContainEqual({ type: 'files', n: 1, files: ['ok.ts'] });
  });
});

describe('ChatController history', () => {
  const saved = { id: 'S1', title: 'First chat', updatedAt: 5 };
  const opened = (extra: Partial<OpenedChat> = {}): OpenedChat => ({
    events: [
      ...said('u', 'user', 'earlier question'),
      ...said('a', 'assistant', 'earlier answer'),
    ],
    interrupted: false,
    createAgent: () => ({ run: async () => {}, sessionId: () => 'S1' }),
    close: async () => {},
    ...extra,
  });
  function history(
    extra: Partial<HistoryPort> = {},
  ): HistoryPort & { removed: string[] } {
    const removed: string[] = [];
    return {
      removed,
      list: async () => [saved],
      remove: async (id) => void removed.push(id),
      open: async () => opened(),
      ...extra,
    };
  }

  it('lists the saved chats, or says it failed', async () => {
    const ok = setup({ history: history() });
    ok.controller.receive({ type: 'history' });
    await settle();
    expect(ok.sent).toContainEqual({ type: 'sessions', sessions: [saved] });

    const bad = setup({
      history: history({
        list: async () => {
          throw new Error('x');
        },
      }),
    });
    bad.controller.receive({ type: 'history' });
    await settle();
    expect(bad.sent).toContainEqual({ type: 'sessions', sessions: [], failed: true });
  });

  it('opens a saved chat: shows it at once and carries on with its agent', async () => {
    const { controller, sent } = setup({ history: history() });

    controller.receive({ type: 'open_session', id: 'S1' });
    await settle();

    expect(controller.items).toMatchObject([
      { role: 'user', text: 'earlier question' },
      { role: 'assistant', text: 'earlier answer' },
    ]);
    // One full state, not a message for every old event.
    expect(sent.filter((m) => m.type === 'item' || m.type === 'append')).toEqual([]);
    expect(sent.at(-1)).toMatchObject({ type: 'state', running: false });
  });

  it('opens a chat that once asked a question as not waiting, once it was answered', async () => {
    const { controller, sent } = setup({
      history: history({
        open: async () =>
          opened({
            events: [
              ...said('a1', 'assistant', 'Which one?'),
              { type: 'run_waiting', question: 'Which one?' },
              ...said('u2', 'user', 'The first.'),
              { type: 'run_started' },
              ...said('a2', 'assistant', 'Done.'),
            ],
          }),
      }),
    });

    controller.receive({ type: 'open_session', id: 'S1' });
    await settle();

    expect(sent.at(-1)).toMatchObject({ type: 'state', waiting: false });
  });

  it('opens a chat that is still waiting for an answer as waiting', async () => {
    const { controller, sent } = setup({
      history: history({
        open: async () =>
          opened({
            events: [
              ...said('a1', 'assistant', 'Q'),
              { type: 'run_waiting', question: 'Q' },
            ],
          }),
      }),
    });

    controller.receive({ type: 'open_session', id: 'S1' });
    await settle();

    expect(sent.at(-1)).toMatchObject({ type: 'state', waiting: true });
  });

  it('warns when the chat was cut off in the middle of a run', async () => {
    const { controller } = setup({
      history: history({ open: async () => opened({ events: [], interrupted: true }) }),
    });

    controller.receive({ type: 'open_session', id: 'S1' });
    await settle();

    expect(controller.items[0]).toMatchObject({ kind: 'notice', level: 'warning' });
  });

  it('keeps the view alive when showing an old chat breaks halfway', async () => {
    let calls = 0;
    const { controller, sent } = setup({
      redact: () => {
        // Called while an old tool result is shown again.
        if (++calls > 0) throw new Error('boom');
        return '';
      },
      history: history({
        open: async () =>
          opened({
            events: [
              { type: 'tool_requested', call: { id: '1', name: 'read_file', input: {} } },
              { type: 'tool_result', toolUseId: '1', content: 'x', isError: false },
            ],
          }),
      }),
    });

    controller.receive({ type: 'open_session', id: 'S1' });
    await settle();
    sent.length = 0;
    controller.receive({ type: 'ready' });

    // The screen still gets messages, and the user was told.
    expect(sent).toMatchObject([{ type: 'state' }]);
    expect(controller.items[0]).toMatchObject({ kind: 'notice', level: 'error' });
  });

  it('tells the list, not the chat, when a run is going', async () => {
    let finish = () => {};
    const created: Agent = {
      run: () => new Promise<void>((resolve) => (finish = resolve)),
    };
    const sent: ToWebview[] = [];
    const controller = new ChatController(() => created, { history: history() });
    controller.attach((m) => sent.push(m));
    controller.receive({ type: 'send', text: 'busy' });

    controller.receive({ type: 'open_session', id: 'S1' });
    await settle();

    expect(notes(sent)).toEqual([expect.stringContaining('Stop')]);
    expect(controller.items.map((i) => i.kind)).toEqual([]);
    finish();
  });

  it('does nothing for the chat that is already open', async () => {
    let calls = 0;
    const controller = new ChatController(
      () => ({ run: async () => {}, sessionId: () => 'S1' }),
      {
        history: history({
          open: async () => {
            calls++;
            throw new Error('should not open');
          },
        }),
      },
    );
    controller.attach(() => {});

    controller.receive({ type: 'open_session', id: 'S1' });
    await settle();

    expect(calls).toBe(0);
  });

  it('tells the list when a chat cannot be opened, without details', async () => {
    const { controller, sent } = setup({
      history: history({
        open: async () => {
          throw new Error('broken disk');
        },
      }),
    });

    controller.receive({ type: 'open_session', id: 'S1' });
    await settle();

    expect(notes(sent)).toEqual([expect.stringContaining('could not be opened')]);
    expect(JSON.stringify(sent)).not.toContain('broken disk');
  });

  it('lets go of a chat that was opened too late, because the user started another', async () => {
    let release: () => void = () => {};
    let closed = 0;
    const slow = history({
      open: () =>
        new Promise((resolve) => {
          release = () =>
            resolve(
              opened({
                events: said('a', 'assistant', 'late'),
                close: async () => void closed++,
              }),
            );
        }),
    });
    const { controller } = setup({ history: slow });

    controller.receive({ type: 'open_session', id: 'S1' });
    controller.receive({ type: 'new_chat' });
    release();
    await settle();

    expect(controller.items).toEqual([]);
    expect(closed).toBe(1);
  });

  it('deletes a chat and sends the new list', async () => {
    const port = history();
    const { controller, sent } = setup({ history: port });

    controller.receive({ type: 'delete_session', id: 'S2' });
    await settle();

    expect(port.removed).toEqual(['S2']);
    expect(sent.at(-1)).toMatchObject({ type: 'sessions' });
  });

  it('starts a fresh chat when the open one is deleted, and keeps the list on screen', async () => {
    const port = history();
    const sent: ToWebview[] = [];
    const controller = new ChatController(
      () => ({ run: async () => {}, sessionId: () => 'S1' }),
      { history: port },
    );
    controller.attach((m) => sent.push(m));
    controller.receive({ type: 'send', text: 'hi' });
    await settle();

    controller.receive({ type: 'delete_session', id: 'S1' });
    await settle();

    expect(port.removed).toEqual(['S1']);
    expect(controller.items).toEqual([]);
    expect(sent.filter((m) => m.type === 'state').at(-1)).toMatchObject({
      keepList: true,
    });
    expect(sent.at(-1)).toMatchObject({ type: 'sessions' });
  });

  it('keeps the chat and tells the list when a delete fails', async () => {
    const sent: ToWebview[] = [];
    const controller = new ChatController(
      (emit) => ({
        run: async () => said('m', 'user', 'hi').forEach(emit),
        sessionId: () => 'S1',
      }),
      {
        history: history({
          remove: async () => {
            throw new Error('x');
          },
        }),
      },
    );
    controller.attach((m) => sent.push(m));
    controller.receive({ type: 'send', text: 'hi' });
    await settle();

    controller.receive({ type: 'delete_session', id: 'S1' });
    await settle();

    expect(notes(sent)).toEqual([expect.stringContaining('could not be deleted')]);
    expect(controller.items.length).toBeGreaterThan(0);
  });
});
