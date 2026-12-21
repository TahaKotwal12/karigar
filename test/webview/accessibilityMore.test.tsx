// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../webview/src/App';
import type { Bridge } from '../../webview/src/bridge';
import { PipelineScreen } from '../../webview/src/pipeline/PipelineScreen';
import type { Item } from '../../webview/src/protocol';
import { SettingsApp } from '../../webview/src/settings/SettingsApp';

afterEach(cleanup);

function pretend() {
  const listeners = new Set<(data: unknown) => void>();
  const posted: { n?: number }[] = [];
  const bridge: Bridge<never> = {
    post: (message) => posted.push(message),
    subscribe: (next) => {
      listeners.add(next);
      return () => listeners.delete(next);
    },
    getState: () => undefined,
    setState: () => undefined,
  };
  const send = (...messages: object[]) =>
    messages.forEach((m) => act(() => listeners.forEach((fn) => fn(m))));
  return { bridge, send, posted };
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => {
  button(name).focus();
  fireEvent.click(button(name));
};
const said = () => document.querySelector('.announcer')?.textContent ?? '';

function chat(items: Item[] = []) {
  const host = pretend();
  render(<App bridge={host.bridge} />);
  host.send({ type: 'state', items, running: false });
  const input = () =>
    screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message to Karigar' });
  const type = (value: string) => fireEvent.change(input(), { target: { value } });
  const add = (item: Item) => host.send({ type: 'item', item });
  const reply = (text: string) => {
    host.send({ type: 'running', running: true });
    add({ kind: 'message', id: 'm9', role: 'assistant', text });
    host.send({ type: 'running', running: false });
  };
  return { ...host, input, type, add, reply };
}

const old: Item = { kind: 'message', id: 'm0', role: 'assistant', text: 'old' };

describe('chat announcements', () => {
  it('reads the answer to a slash command', () => {
    const app = chat();

    app.add({ kind: 'message', id: 'u1', role: 'user', text: '/help' });
    app.add({ kind: 'message', id: 'a1', role: 'assistant', text: 'Commands: /cost' });

    expect(said()).toBe('Karigar replied: Commands: /cost');
  });

  it('reads the answer when it arrives in the same redraw as the command', () => {
    const app = chat([old]);

    app.send({
      type: 'state',
      running: false,
      items: [
        old,
        { kind: 'message', id: 'u1', role: 'user', text: '/help' },
        { kind: 'message', id: 'a1', role: 'assistant', text: 'Commands.' },
      ],
    });

    expect(said()).toBe('Karigar replied: Commands.');
  });

  it('reads a warning', () => {
    const app = chat([old]);

    app.add({ kind: 'notice', id: 'n1', level: 'warning', text: 'No such command.' });

    expect(said()).toBe('Warning: No such command.');
  });

  it('stays quiet when another saved chat replaces this one', () => {
    const app = chat([old]);

    app.send({
      type: 'state',
      running: false,
      items: [{ kind: 'message', id: 'x', role: 'assistant', text: 'other' }],
    });

    expect(said()).toBe('');
  });

  it('says when Karigar is waiting for an answer', () => {
    const app = chat();

    app.send({ type: 'status', waiting: true });

    expect(said()).toBe('Karigar is waiting for your answer.');
  });

  it('keeps the signs that are part of the words', () => {
    const app = chat();

    app.reply('## Done\n**Yes**: `x > 5` in C# gives 2*3.');

    expect(said()).toBe('Karigar replied: Done Yes: x > 5 in C# gives 2*3.');
  });

  it('reads the words that follow a very long piece of code', () => {
    const app = chat();

    app.reply(`\`\`\`\n${'x = 1\n'.repeat(1000)}\`\`\`\nThat is the file.`);

    expect(said()).toBe('Karigar replied: (code block) That is the file.');
  });
});

describe('chat focus', () => {
  const commands = [{ name: 'help', summary: 'Show help' }];

  it('opens the slash menu again after it was closed and the box emptied', () => {
    const app = chat();
    app.send({ type: 'slash_commands', commands });
    app.type('/');
    fireEvent.keyDown(app.input(), { key: 'Escape' });

    app.type('');
    app.type('/');

    expect(screen.queryByRole('listbox')).not.toBeNull();
  });

  it('goes to the message box when a saved chat is opened', () => {
    const app = chat();
    press('History');
    app.send({ type: 'sessions', sessions: [{ id: 's', title: 'A', updatedAt: 1 }] });

    press('Open chat: A');
    app.send({ type: 'state', items: [old], running: false });

    expect(document.activeElement).toBe(app.input());
  });

  it('goes to the empty note after the last chat is deleted', () => {
    const app = chat();
    press('History');
    app.send({ type: 'sessions', sessions: [{ id: 's', title: 'A', updatedAt: 1 }] });

    press('Delete chat: A');
    press('Yes, delete');
    app.send({ type: 'sessions', sessions: [] });

    expect(document.activeElement).toBe(screen.getByText(/No saved chats yet/));
  });
});

const task = (n: number) => ({
  id: `t${n}`,
  title: `Task ${n}`,
  description: 'Do it',
  doneWhen: ['it works'],
  filesHint: [],
  status: 'pending',
  attempts: 0,
});

const run = (over: object = {}, tasks = [task(1), task(2)]) => ({
  type: 'pipeline_run',
  active: true,
  run: {
    id: 'r1',
    requirement: 'x',
    status: 'running',
    plan: { testCommand: 'npm test', language: 'TS', tasks, risks: [] },
    warnings: [],
    checkpoints: [],
    startedAt: 1,
    ...over,
  },
});
const planRun = (tasks?: ReturnType<typeof task>[]) =>
  run({ status: 'awaiting_plan_approval', gate: { kind: 'plan_approval' } }, tasks);

function pipeline() {
  const host = pretend();
  render(<PipelineScreen bridge={host.bridge} />);
  const screenMain = () => screen.getByRole('main', { name: 'Pipeline' });
  return { ...host, screenMain };
}

describe('pipeline announcements', () => {
  it('says when the plan is being written and when the run is working', () => {
    const app = pipeline();

    app.send(run({ status: 'planning' }));
    expect(said()).toBe('The Planner is writing a plan.');
    app.send(run());

    expect(said()).toBe('The run is working.');
  });

  it('says both a new warning and that the run failed', () => {
    const app = pipeline();
    app.send(run());

    app.send(run({ status: 'failed', warnings: [{ kind: 'x', message: 'No tests.' }] }));

    expect(said()).toBe('Warning: No tests. The run failed.');
  });

  it('reads a new warning', () => {
    const app = pipeline();
    app.send(run());

    app.send(run({ warnings: [{ kind: 'x', message: 'Tests were not run.' }] }));

    expect(said()).toBe('Warning: Tests were not run.');
  });
});

describe('pipeline focus', () => {
  it('stays on the screen after Stop run', () => {
    const app = pipeline();
    app.send(run());

    press('Stop run');

    expect(document.activeElement).toBe(app.screenMain());
  });

  it('stays on the screen after a run is started', () => {
    const app = pipeline();
    const box = screen.getByLabelText('What should be built?');
    fireEvent.change(box, { target: { value: 'add sum' } });
    box.focus();

    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });

    expect(document.activeElement).toBe(app.screenMain());
  });

  it('stays on the screen after a run is resumed', () => {
    const app = pipeline();
    app.send({ ...run(), active: false });

    press('Resume this run');

    expect(document.activeElement).toBe(app.screenMain());
  });

  it('goes to Add after removing from a full plan', () => {
    const app = pipeline();
    app.send(planRun([1, 2, 3, 4, 5, 6, 7, 8].map(task)));

    press('Remove task 8');

    expect(document.activeElement).toBe(button('Add a task'));
  });

  it('goes to the other arrow when a task reaches the end', () => {
    const app = pipeline();
    app.send(planRun());

    press('Move task 2 up');

    expect(document.activeElement).toBe(button('Move task 1 down'));
  });
});

const preset = {
  id: 'groq',
  label: 'Groq',
  baseUrl: 'https://api.example/v1',
  adapter: 'openai-compatible',
  needsKey: true,
  notes: 'A note.',
  docsUrl: '',
  defaultModels: ['m1'],
  supportsModelList: true,
};
const state = {
  type: 'settings_state',
  presets: [preset],
  providers: [
    {
      id: 'groq',
      presetId: 'groq',
      label: 'Groq',
      baseUrl: 'https://api.example/v1',
      adapter: 'openai-compatible',
      defaultModel: 'm1',
      needsKey: true,
      hasKey: true,
      insecure: false,
    },
  ],
  models: [],
  problems: [],
};
const safety = {
  type: 'settings_general',
  roles: {},
  choices: [],
  safety: {
    autoApproveReads: true,
    autoApproveWrites: false,
    autoApproveSafeCommands: false,
    commandTimeoutSec: 120,
    testPathGlobs: ['**/test/**'],
  },
  budget: {
    maxTokensPerRun: 0,
    maxCostUsdPerRun: 0,
    maxIterations: 25,
    maxRetriesPerTask: 3,
  },
};

describe('settings focus', () => {
  it.each(['Keep asking', 'Yes, allow it'])('returns to the switch after %s', (name) => {
    const host = pretend();
    render(<SettingsApp bridge={host.bridge} />);
    host.send(state, safety);
    const box = screen.getByLabelText('Save file changes without asking');
    fireEvent.click(box);

    press(name);

    expect(document.activeElement).toBe(box);
  });

  it('leaves the cursor where the person has moved to meanwhile', () => {
    const host = pretend();
    render(<SettingsApp bridge={host.bridge} />);
    host.send(state);
    press('Test groq');
    button('Edit groq').focus();

    const n = host.posted.at(-1)?.n;
    host.send({ type: 'settings_test_result', n, id: 'groq', ok: true, message: 'Ok.' });

    expect(document.activeElement).toBe(button('Edit groq'));
  });

  it('gives the cursor back to a button that was off while it worked', () => {
    const host = pretend();
    render(<SettingsApp bridge={host.bridge} />);
    host.send(state);

    press('Test groq');
    // A browser drops the cursor of a switched-off button.
    (document.activeElement as HTMLElement).blur();
    const n = host.posted.at(-1)?.n;
    host.send({
      type: 'settings_test_result',
      n,
      id: 'groq',
      ok: true,
      message: 'Fine.',
    });

    expect(document.activeElement).toBe(button('Test groq'));
  });
});
