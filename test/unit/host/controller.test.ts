import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '../../../src/core/types';
import {
  ChatController,
  type Agent,
  type CreateAgent,
} from '../../../src/host/controller';
import { renderWebviewPage } from '../../../src/host/webviewHtml';
import type { ToWebview } from '../../../webview/src/protocol';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const createEchoAgent: CreateAgent = (emit) => ({
  async run(input) {
    const reply = (role: 'user' | 'assistant', text: string) => {
      const messageId = `${role}-${input}`;
      emit({ type: 'message_start', messageId, role });
      emit({ type: 'text_delta', messageId, text });
    };
    reply('user', input);
    reply('assistant', `You said: ${input}`);
  },
});

function setup(create: (emit: (event: AgentEvent) => void) => Agent = createEchoAgent) {
  const sent: ToWebview[] = [];
  const controller = new ChatController(create);
  controller.attach((message) => sent.push(message));
  const texts = () =>
    controller.items.flatMap((item) => ('text' in item ? [item.text] : []));
  return { controller, sent, texts };
}

describe('ChatController', () => {
  it('echoes what the user sends', async () => {
    const { controller, texts, sent } = setup();
    controller.receive({ type: 'send', text: 'hello' });
    await settle();
    expect(texts()).toEqual(['hello', 'You said: hello']);
    expect(sent.at(-1)).toEqual({ type: 'running', running: false });
  });

  it('ignores a malformed message', async () => {
    const { controller, sent } = setup();
    controller.receive({ type: 'send', text: 42 });
    controller.receive('nonsense');
    await settle();
    expect(sent).toEqual([]);
  });

  it('sends the whole chat when the view says it is ready', async () => {
    const { controller, sent } = setup();
    controller.receive({ type: 'send', text: 'hello' });
    await settle();
    sent.length = 0;
    controller.receive({ type: 'ready' });
    expect(sent).toMatchObject([
      { type: 'state', items: controller.items, running: false },
    ]);
  });

  it('shows tools, warnings, the summary and questions', async () => {
    const events: AgentEvent[] = [
      { type: 'tool_requested', call: { id: '1', name: 'read_file', input: {} } },
      { type: 'tool_result', toolUseId: '1', content: 'x', isError: true },
      { type: 'warning', message: 'careful' },
      { type: 'error', userMessage: 'broke', retryable: false },
      {
        type: 'tool_requested',
        call: { id: '2', name: 'attempt_completion', input: { summary: 'All done.' } },
      },
      { type: 'run_waiting', question: 'Which one?' },
    ];
    const { controller, texts } = setup((emit) => ({
      run: async () => events.forEach(emit),
    }));
    controller.receive({ type: 'send', text: 'go' });
    await settle();
    expect(controller.items[0]).toMatchObject({ name: 'read_file', status: 'failed' });
    expect(texts()).toEqual(['careful', 'broke', 'All done.', 'Which one?']);
  });

  it('shows a pause for the provider only while it lasts', async () => {
    const pause = (message: string): AgentEvent => ({
      type: 'provider_waiting',
      message,
    });
    let emit: (event: AgentEvent) => void = () => {};
    const { controller, texts } = setup((send) => {
      emit = send;
      return { run: () => new Promise<void>(() => {}) };
    });
    controller.receive({ type: 'send', text: 'go' });
    await settle();

    emit(pause('Waiting 20 seconds'));
    emit(pause('Waiting 40 seconds'));
    expect(texts()).toEqual(['Waiting 40 seconds']);

    emit({ type: 'warning', message: 'careful' });
    expect(texts()).toEqual(['careful']);
  });

  it('stops the run, and refuses a second one meanwhile', async () => {
    let runs = 0;
    let stopped = false;
    const { controller, texts } = setup(() => ({
      run: (_input, signal) =>
        new Promise<void>((resolve) => {
          runs++;
          signal.addEventListener('abort', () => {
            stopped = true;
            resolve();
          });
        }),
    }));
    controller.receive({ type: 'send', text: 'a' });
    controller.receive({ type: 'send', text: 'b' });
    expect(runs).toBe(1);
    expect(texts()[0]).toContain('still working');
    controller.receive({ type: 'stop' });
    await settle();
    expect(stopped).toBe(true);
  });

  it('starts a clean chat and ignores late events from the old one', async () => {
    let late = () => {};
    const { controller, texts } = setup((emit) => ({
      run: async () => {
        late = () => emit({ type: 'warning', message: 'old' });
      },
    }));
    controller.receive({ type: 'send', text: 'a' });
    controller.receive({ type: 'new_chat' });
    late();
    expect(texts()).toEqual([]);
  });

  it('does not let a stopped old run end a newer one', async () => {
    const finish: (() => void)[] = [];
    const { controller, sent } = setup(() => ({
      run: () => new Promise<void>((resolve) => finish.push(resolve)),
    }));
    controller.receive({ type: 'send', text: 'a' });
    controller.receive({ type: 'new_chat' });
    expect(sent.at(-1)).toMatchObject({ type: 'state', items: [], running: false });
    controller.receive({ type: 'send', text: 'b' });
    finish[0]?.();
    await settle();
    expect(sent.filter((m) => m.type === 'running').at(-1)).toEqual({
      type: 'running',
      running: true,
    });
  });

  it('shows a plain error when the agent crashes', async () => {
    const { controller, texts, sent } = setup(() => ({
      run: async () => {
        throw new Error('secret detail');
      },
    }));
    controller.receive({ type: 'send', text: 'a' });
    await settle();
    expect(texts().join()).toContain('went wrong');
    expect(texts().join()).not.toContain('secret detail');
    expect(sent.at(-1)).toEqual({ type: 'running', running: false });
  });
});

describe('ChatController with a real run', () => {
  const feed = (events: AgentEvent[]) =>
    setup((emit) => ({ run: async () => events.forEach(emit) }));

  it('shows no empty bubble for a thinking-only message', async () => {
    const { controller } = feed([
      { type: 'message_start', messageId: 'm', role: 'assistant' },
      { type: 'reasoning_delta', messageId: 'm', text: 'hmm' },
    ]);
    controller.receive({ type: 'send', text: 'go' });
    await settle();
    expect(controller.items).toEqual([]);
  });

  it('takes a discarded half reply off the screen', async () => {
    const { controller, texts, sent } = feed([
      { type: 'message_start', messageId: 'm', role: 'assistant' },
      { type: 'text_delta', messageId: 'm', text: 'half' },
      { type: 'message_discarded', messageId: 'm' },
    ]);
    controller.receive({ type: 'send', text: 'go' });
    await settle();
    expect(texts()).toEqual([]);
    expect(sent).toContainEqual({ type: 'remove', id: 'm' });
  });

  it('shows the target and result of a tool, with keys blacked out', async () => {
    const key = 'sk-ant-' + 'a1B2'.repeat(10);
    const { controller } = feed([
      {
        type: 'tool_requested',
        call: { id: '1', name: 'read_file', input: { path: 'a.ts' } },
      },
      { type: 'tool_result', toolUseId: '1', content: key, isError: false },
    ]);
    controller.receive({ type: 'send', text: 'go' });
    await settle();
    expect(controller.items[0]).toMatchObject({ target: 'a.ts', status: 'done' });
    expect(JSON.stringify(controller.items)).not.toContain(key);
  });

  it('reports usage and that it is waiting for an answer', async () => {
    const total = { in: 10, out: 5, estimated: true, costUsd: 0.5 };
    const { controller, sent } = feed([
      {
        type: 'usage',
        usage: total,
        meter: { total, run: total, spentUsd: 0.5 },
      },
      { type: 'run_waiting', question: 'Which?' },
    ]);
    controller.receive({ type: 'send', text: 'go' });
    await settle();
    expect(sent.filter((m) => m.type === 'status').at(-1)).toMatchObject({
      usage: { tokens: 15, costUsd: 0.5, estimated: true },
      waiting: true,
    });
  });

  it('hands the text back when it refuses a send', () => {
    const { controller, sent } = setup(() => ({ run: () => new Promise(() => {}) }));
    controller.receive({ type: 'send', text: 'a' });
    controller.receive({ type: 'send', text: 'b' });
    expect(sent).toContainEqual({ type: 'rejected', text: 'b' });
  });

  it('waits for the old run before the new chat starts, then closes it', async () => {
    const order: string[] = [];
    let finish = () => {};
    let made = 0;
    const { controller } = setup(() => {
      const name = `agent${++made}`;
      return {
        run: () =>
          new Promise<void>((resolve) => {
            order.push(`run ${name}`);
            if (name === 'agent1') finish = resolve;
            else resolve();
          }),
        close: async () => void order.push(`close ${name}`),
      };
    });
    controller.receive({ type: 'send', text: 'a' });
    controller.receive({ type: 'new_chat' });
    controller.receive({ type: 'send', text: 'b' });
    await settle();
    expect(order).toEqual(['run agent1']);
    finish();
    await settle();
    expect(order).toContain('run agent2');
    expect(order).toContain('close agent1');
  });

  it('says it stopped when Stop ends a run', async () => {
    const { controller, texts, sent } = setup(() => ({
      run: (_input, signal) =>
        new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve())),
    }));
    controller.receive({ type: 'send', text: 'a' });
    controller.receive({ type: 'stop' });
    await settle();
    expect(texts()).toEqual(['Stopped.']);
    // Nothing was shown, so the words go back to the user.
    expect(sent).toContainEqual({ type: 'rejected', text: 'a' });
  });
});

describe('ChatController approvals', () => {
  const card = (extra = {}) => ({
    id: 'c1',
    what: 'exec' as const,
    risk: 'exec-other' as const,
    title: 'Run a command',
    command: 'npm publish',
    sensitive: false,
    ...extra,
  });

  it('shows a card, passes the answer on and shows the outcome', async () => {
    const answers: unknown[] = [];
    let emit: (event: AgentEvent) => void = () => {};
    const { controller, sent } = setup((on) => {
      emit = on;
      return {
        run: async () => {},
        approvals: {
          decide: (id, choice) => void answers.push([id, choice]),
          viewDiff: async (id) => void answers.push(['diff', id]),
          summary: () => ({
            auto: ['safe commands'],
            counts: { approved: 1, rejected: 0, auto: 0 },
          }),
        },
      };
    });
    emit({ type: 'approval_requested', approval: card() });
    expect(controller.items[0]).toMatchObject({ kind: 'approval', status: 'pending' });
    expect(sent.at(-1)).toMatchObject({ type: 'status', auto: ['safe commands'] });

    controller.receive({ type: 'decide', id: 'c1', approved: false, reason: 'no' });
    controller.receive({ type: 'view_diff', id: 'c1' });
    emit({ type: 'approval_settled', id: 'c1', outcome: 'rejected', note: 'no' });

    expect(answers).toEqual([
      ['c1', { approved: false, reason: 'no' }],
      ['diff', 'c1'],
    ]);
    expect(controller.items[0]).toMatchObject({ status: 'rejected', note: 'no' });
  });

  it('masks your saved key in the command and keeps the text to edit intact', () => {
    const key = 'sk-ant-' + 'a1B2'.repeat(10);
    let emit: (event: AgentEvent) => void = () => {};
    const controller = new ChatController(
      (on) => {
        emit = on;
        return { run: async () => {} };
      },
      { mask: (text) => text.replaceAll(key, '[your saved key]') },
    );
    controller.attach(() => {});
    emit({
      type: 'approval_requested',
      approval: card({ command: `curl -H ${key}`, editable: `token=${key}` }),
    });

    const item = controller.items[0];
    expect(JSON.stringify({ ...item, editable: undefined })).not.toContain(key);
    expect(item?.kind === 'approval' && item.editable).toContain(key);
  });

  it('tells the owner when a card needs them', () => {
    let calls = 0;
    let emit: (event: AgentEvent) => void = () => {};
    const controller = new ChatController(
      (on) => {
        emit = on;
        return { run: async () => {} };
      },
      { needsUser: () => void calls++ },
    );
    controller.attach(() => {});
    emit({ type: 'approval_requested', approval: card() });
    expect(calls).toBe(1);
  });
});

describe('webview page', () => {
  const page = renderWebviewPage({
    cspSource: 'vscode-resource:',
    nonce: 'abc123',
    script: 'vscode-resource:/main.js',
    style: 'vscode-resource:/main.css',
  });

  it('allows only our own script and styles', () => {
    expect(page).toContain(
      "default-src 'none'; style-src vscode-resource:; script-src 'nonce-abc123'; img-src data:;",
    );
    expect(page).toContain('<script nonce="abc123" src="vscode-resource:/main.js">');
    expect(page).not.toMatch(/unsafe-|https?:/);
  });
});

describe('settings entry points', () => {
  it('opens the settings tab when the chat asks', () => {
    let opened = 0;
    const controller = new ChatController(createEchoAgent, {
      openSettings: () => opened++,
    });

    controller.receive({ type: 'open_settings' });

    expect(opened).toBe(1);
  });

  it('marks the settings page so the right screen loads, with the same strict policy', () => {
    const page = renderWebviewPage({
      cspSource: 'vscode-resource:',
      nonce: 'n1',
      script: 'vscode-resource:/main.js',
      style: 'vscode-resource:/main.css',
      view: 'settings',
    });

    expect(page).toContain('<body data-view="settings">');
    expect(page).toContain("script-src 'nonce-n1';");
  });
});

describe('keys on the chat screen', () => {
  // Built from pieces so no scanner mistakes a made-up value for a real key.
  const key = 'sk-' + 'Zq7Rt2Wm5Y'.repeat(3);

  const emitting = (events: AgentEvent[]) =>
    setup((emit) => ({
      async run() {
        for (const event of events) emit(event);
      },
    }));

  it('hides a key in a reply, even one that arrives in two pieces', async () => {
    const { controller, sent } = emitting([
      { type: 'message_start', messageId: 'm', role: 'assistant' },
      { type: 'text_delta', messageId: 'm', text: `Here: ${key.slice(0, 8)}` },
      { type: 'text_delta', messageId: 'm', text: `${key.slice(8)} done` },
      { type: 'text_delta', messageId: 'm', text: '.' },
    ]);
    controller.receive({ type: 'send', text: 'go' });
    await settle();

    expect(controller.items).toMatchObject([{ text: 'Here: [redacted] done.' }]);
    expect(JSON.stringify(sent)).not.toContain(key);
  });

  it('shows all of a long reply, and hides a key at its very end', async () => {
    const piece = 'twenty letters here ';
    const { controller, sent } = emitting([
      { type: 'message_start', messageId: 'm', role: 'assistant' },
      ...Array.from({ length: 2_000 }, () => ({
        type: 'text_delta' as const,
        messageId: 'm',
        text: piece,
      })),
      { type: 'text_delta', messageId: 'm', text: key.slice(0, 8) },
      { type: 'text_delta', messageId: 'm', text: key.slice(8) },
    ]);
    controller.receive({ type: 'send', text: 'go' });
    await settle();

    expect(controller.items).toMatchObject([
      { text: `${piece.repeat(2_000)}[redacted]` },
    ]);
    // Far fewer screen updates than pieces: each one re-checks the whole reply.
    expect(sent.filter((m) => m.type === 'append').length).toBeLessThan(600);
    expect(JSON.stringify(sent)).not.toContain(key);
  });

  it('shows the waiting words before anything else, while the run goes on', async () => {
    const delta = (text: string): AgentEvent => ({
      type: 'text_delta',
      messageId: 'm',
      text,
    });
    const events: AgentEvent[] = [
      { type: 'message_start', messageId: 'm', role: 'assistant' },
      delta('x'.repeat(1_000)),
      delta('end'),
      { type: 'warning', message: 'careful' },
    ];
    const { controller } = setup((emit) => ({
      run: () => {
        events.forEach(emit);
        return new Promise<void>(() => {});
      },
    }));
    controller.receive({ type: 'send', text: 'go' });
    await settle();

    expect(controller.items).toMatchObject([
      { text: `${'x'.repeat(1_000)}end` },
      { text: 'careful' },
    ]);
  });

  it('hides a key in a question, a warning and an error', async () => {
    const { controller, sent } = emitting([
      { type: 'run_waiting', question: `Is ${key} right?` },
      { type: 'warning', message: `Saw ${key}` },
      { type: 'error', userMessage: `Failed with ${key}`, retryable: false },
    ]);
    controller.receive({ type: 'send', text: 'go' });
    await settle();

    expect(controller.items).toHaveLength(3);
    expect(JSON.stringify(sent)).not.toContain(key);
  });
});
