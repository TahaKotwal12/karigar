// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Bridge } from '../../webview/src/bridge';
import { PipelineScreen } from '../../webview/src/pipeline/PipelineScreen';
import type {
  PipelineToHost,
  PipelineToWebview,
  RunSummary,
  RunView,
} from '../../webview/src/pipelineProtocol';

afterEach(cleanup);

function open() {
  const posted: PipelineToHost[] = [];
  const listeners = new Set<(data: unknown) => void>();
  const bridge: Bridge<PipelineToHost> = {
    post: (m) => posted.push(m),
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getState: () => undefined,
    setState: () => undefined,
  };
  render(<PipelineScreen bridge={bridge} />);
  const send = (...messages: PipelineToWebview[]) =>
    act(() => messages.forEach((m) => listeners.forEach((fn) => fn(m))));
  return { posted, send, last: () => posted[posted.length - 1] };
}

const task = (status = 'pending') => ({
  id: 't1',
  title: 'Add sum',
  description: '',
  doneWhen: ['it works'],
  filesHint: [],
  status,
  attempts: 0,
});

const runOf = (over: Partial<RunView> = {}): RunView => ({
  id: 'r1',
  requirement: 'add a sum function',
  status: 'completed',
  plan: { testCommand: 'npm test', language: 'TS', tasks: [task('passed')], risks: [] },
  warnings: [],
  checkpoints: [],
  startedAt: Date.now() - 9_000,
  finishedAt: Date.now() - 1_000,
  ...over,
});
const run = (over: Partial<RunView> = {}, active = false): PipelineToWebview => ({
  type: 'pipeline_run',
  run: runOf(over),
  active,
});
const summary = (id: string, status: RunSummary['status'], text = id): RunSummary => ({
  id,
  requirement: `requirement ${text}`,
  status,
  startedAt: Date.now() - 60_000,
});
const runs = (list: RunSummary[], failed = false): PipelineToWebview => ({
  type: 'pipeline_runs',
  runs: list,
  ...(failed && { failed }),
});
const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }));

describe('run history', () => {
  it('says it is loading until the list arrives', () => {
    open();
    expect(screen.getByText('Loading earlier runs…')).toBeTruthy();
  });

  it('says so when there are no earlier runs', () => {
    const { send } = open();
    send(runs([]));
    expect(screen.getByText(/No earlier runs yet/)).toBeTruthy();
  });

  it('can try again when the list could not be read', () => {
    const { send, last } = open();
    send(runs([], true));
    expect(screen.getByRole('alert').textContent).toContain('could not be read');
    click('Try again');
    expect(last()).toEqual({ type: 'pipeline_list' });
  });

  it('lists the runs in the order given, with their state in words', () => {
    const { send } = open();
    send(
      runs([summary('a', 'completed'), summary('b', 'failed'), summary('c', 'stopped')]),
    );
    const items = screen
      .getAllByRole('listitem')
      .filter((li) => li.className === 'history-run');
    expect(items.map((li) => li.textContent)).toEqual([
      expect.stringContaining('requirement a'),
      expect.stringContaining('requirement b'),
      expect.stringContaining('requirement c'),
    ]);
    expect(items[0]?.textContent).toContain('✓ completed');
    expect(items[1]?.textContent).toContain('✗ failed');
    expect(items[2]?.textContent).toContain('■ stopped');
  });

  it('offers Resume for an unfinished run only, and sends its id', () => {
    const { send, last } = open();
    send(runs([summary('a', 'completed'), summary('b', 'awaiting_decision')]));
    expect(screen.getAllByRole('button', { name: /^Resume run/ })).toHaveLength(1);
    click('Resume run: requirement b');
    expect(last()).toEqual({ type: 'pipeline_resume', runId: 'b' });
  });

  it('keeps Resume off while another run is working', () => {
    const { send } = open();
    send(run({ id: 'x', status: 'running', finishedAt: undefined }, true));
    send(runs([summary('b', 'running')]));
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: /^Resume run/ }).disabled,
    ).toBe(true);
  });
});

describe('age', () => {
  it('shows how long ago a run began', () => {
    const { send } = open();
    send(runs([summary('a', 'completed')]));
    expect(screen.getByText('1 min ago')).toBeTruthy();
  });
});

describe('resume', () => {
  it('shows a Resume button on an interrupted run on screen', () => {
    const { send, last } = open();
    send(run({ status: 'running', finishedAt: undefined }, false));
    click('Resume this run');
    expect(last()).toEqual({ type: 'pipeline_resume', runId: 'r1' });
  });

  it('has no Resume button on a run that is working', () => {
    const { send } = open();
    send(run({ status: 'running', finishedAt: undefined }, true));
    expect(screen.queryByRole('button', { name: 'Resume this run' })).toBeNull();
  });
});

describe('checkpoint restore buttons', () => {
  it('sends nothing until the person confirms', () => {
    const { send, last } = open();
    send(run({ startCheckpoint: 'cp0', checkpoints: [] }));

    click('Restore: Before the run started');
    expect(last()?.type).not.toBe('pipeline_restore');
    expect(screen.getByRole('alert').textContent).toMatch(/your own edits since then/);
    click('Keep my files');

    expect(last()?.type).not.toBe('pipeline_restore');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('sends the checkpoint of the button that was pressed', () => {
    const { send, last } = open();
    send(run({ startCheckpoint: 'cp0', checkpoints: ['cp1', 'cp2'] }));
    expect(screen.getAllByRole('button', { name: /^Restore:/ })).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Restore: Checkpoint 1' })).toBeTruthy();
    click('Restore: Before the run started');
    click('Yes, restore');
    expect(last()).toEqual({
      type: 'pipeline_restore',
      runId: 'r1',
      checkpointId: 'cp0',
    });
    click(/^Restore: Checkpoint 2/);
    click('Yes, restore');
    expect(last()).toEqual({
      type: 'pipeline_restore',
      runId: 'r1',
      checkpointId: 'cp2',
    });
  });

  it('shows nothing when the run has no checkpoints', () => {
    const { send } = open();
    send(run());
    expect(screen.queryByRole('region', { name: 'Checkpoints' })).toBeNull();
  });

  it('does not offer them while the run is working', () => {
    const { send } = open();
    send(run({ status: 'running', finishedAt: undefined, checkpoints: ['cp1'] }, true));
    expect(screen.queryByRole('region', { name: 'Checkpoints' })).toBeNull();
  });
});

describe('a reloaded view', () => {
  it('fills the lanes of a finished run from the stored events', () => {
    const { send } = open();
    const ev = (e: Record<string, unknown>): PipelineToWebview => ({
      type: 'pipeline_event',
      runId: 'r1',
      event: e as { type: string },
    });
    send(
      run(),
      ev({ type: 'role_started', role: 'architect', taskId: 't1' }),
      ev({ type: 'message_start', messageId: 'm1', role: 'assistant' }),
      ev({ type: 'text_delta', messageId: 'm1', text: 'The design is small.' }),
      ev({ type: 'role_finished', role: 'architect', taskId: 't1' }),
    );
    fireEvent.click(screen.getByRole('button', { name: /^Architect:/ }));
    expect(
      screen.getByRole('region', { name: /Architect activity/ }).textContent,
    ).toContain('The design is small.');
  });
});
