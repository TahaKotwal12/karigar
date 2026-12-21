// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../webview/src/App';
import type { Bridge } from '../../webview/src/bridge';
import { PipelineScreen } from '../../webview/src/pipeline/PipelineScreen';
import type { PipelineToWebview, RunView } from '../../webview/src/pipelineProtocol';
import { SettingsApp } from '../../webview/src/settings/SettingsApp';
import { nameless } from './controls';

afterEach(cleanup);

function pretend() {
  const listeners = new Set<(data: unknown) => void>();
  const bridge: Bridge<never> = {
    post: () => {},
    subscribe: (next) => {
      listeners.add(next);
      return () => listeners.delete(next);
    },
    getState: () => undefined,
    setState: () => undefined,
  };
  const send = (message: object) => act(() => listeners.forEach((fn) => fn(message)));
  return { bridge, send };
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => {
  button(name).focus();
  fireEvent.click(button(name));
};

const task = {
  id: 't1',
  title: 'Add sum',
  description: 'Do it',
  doneWhen: ['it works'],
  filesHint: [],
  status: 'pending',
  attempts: 0,
};

const run = (over: Partial<RunView> = {}): PipelineToWebview => ({
  type: 'pipeline_run',
  active: true,
  run: {
    id: 'r1',
    requirement: 'add a sum function',
    status: 'awaiting_plan_approval',
    plan: { testCommand: 'npm test', language: 'TS', tasks: [task], risks: [] },
    warnings: [],
    checkpoints: [],
    startedAt: 1,
    gate: { kind: 'plan_approval' },
    ...over,
  },
});

const planGate: PipelineToWebview = {
  type: 'pipeline_gate',
  runId: 'r1',
  gateId: 'g1',
  kind: 'plan_approval',
  message: 'Check the plan',
};

function pipeline() {
  const host = pretend();
  const view = render(<PipelineScreen bridge={host.bridge} />);
  const said = () => view.container.querySelector('.announcer')?.textContent ?? '';
  return { ...view, ...host, said };
}

describe('pipeline screen', () => {
  it('says when the run is waiting for an answer', () => {
    const app = pipeline();
    app.send(run());

    app.send(planGate);

    expect(app.said()).toBe('The run is waiting for your answer.');
  });

  it('says how a run ended', () => {
    const app = pipeline();
    app.send(run({ status: 'running' }));

    app.send(run({ status: 'completed' }));

    expect(app.said()).toBe('The run completed.');
  });

  it('does not announce the end of a run that was already over', () => {
    const app = pipeline();

    app.send(run({ status: 'completed' }));

    expect(app.said()).toBe('');
  });

  it('keeps the cursor on the screen after the plan is approved', () => {
    const app = pipeline();
    app.send(run());
    app.send(planGate);

    press('Approve plan');

    expect(document.activeElement).toBe(screen.getByRole('main', { name: 'Pipeline' }));
  });

  it('moves to the new task, or to Add after a removal', () => {
    const app = pipeline();
    app.send(run());
    app.send(planGate);

    press('Add a task');
    expect(document.activeElement).toBe(screen.getByLabelText('Task 2 title'));
    press('Remove task 2');

    expect(document.activeElement).toBe(button('Add a task'));
  });

  it('gives every control a name', () => {
    const app = pipeline();
    app.send(run());
    app.send(planGate);

    expect(nameless(app.container)).toEqual([]);
  });
});

const provider = {
  id: 'groq',
  presetId: 'groq',
  label: 'Groq',
  baseUrl: 'https://api.example/v1',
  adapter: 'openai-compatible',
  defaultModel: 'm1',
  needsKey: true,
  hasKey: true,
  insecure: false,
};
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

function settings() {
  const host = pretend();
  const view = render(<SettingsApp bridge={host.bridge} />);
  host.send({
    type: 'settings_state',
    presets: [preset],
    providers: [provider],
    models: [],
    problems: [],
  });
  return { ...view, ...host };
}

describe('settings screen', () => {
  it('has a main landmark and a name for every control', () => {
    const app = settings();
    press('Edit groq');

    expect(screen.getByRole('main')).toBeTruthy();
    expect(nameless(app.container)).toEqual([]);
  });

  it('moves into the form when it opens, and back to Edit when it closes', () => {
    settings();

    press('Edit groq');
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { name: 'Edit Groq' }),
    );
    press('Close');

    expect(document.activeElement).toBe(button('Edit groq'));
  });

  it('asks before removing with the cursor on Keep', () => {
    settings();

    press('Remove groq');
    expect(document.activeElement).toBe(button('Keep'));
    press('Keep');

    expect(document.activeElement).toBe(button('Remove groq'));
  });

  it('moves to the heading after a provider is removed', () => {
    settings();

    press('Remove groq');
    press('Yes, remove');

    expect(document.activeElement).toBe(
      screen.getByRole('heading', { name: 'Your providers' }),
    );
  });
});

describe('welcome card', () => {
  it('moves to its title when the step changes, but not on first sight', () => {
    const host = pretend();
    render(<App bridge={host.bridge} />);
    host.send({ type: 'state', items: [], running: false });
    host.send({
      type: 'settings_state',
      presets: [{ ...preset, id: 'openrouter', label: 'OpenRouter' }],
      providers: [],
      models: [],
      problems: [],
    });
    expect(document.activeElement).toBe(document.body);

    press('OpenRouter');

    expect(document.activeElement).toBe(
      screen.getByRole('heading', { name: 'Welcome to Karigar' }),
    );
  });
});
