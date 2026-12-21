// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Bridge } from '../../webview/src/bridge';
import { PipelineScreen } from '../../webview/src/pipeline/PipelineScreen';
import type {
  PipelineToHost,
  PipelineToWebview,
  ReportView,
  RunView,
} from '../../webview/src/pipelineProtocol';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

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

const runOf = (over: Partial<RunView> = {}): RunView => ({
  id: 'r1',
  requirement: 'add a sum function',
  status: 'completed',
  plan: {
    testCommand: 'npm test',
    language: 'TS',
    tasks: [
      {
        id: 't1',
        title: 'Add sum',
        description: '',
        doneWhen: ['it works'],
        filesHint: [],
        status: 'passed',
        attempts: 1,
      },
    ],
    risks: [],
  },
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

const reportOf = (over: Partial<ReportView> = {}): ReportView => ({
  runId: 'r1',
  verdict: 'VERIFIED',
  verdictReason: 'Every task passed and the final check passed.',
  summary: 'I built sum and the tests pass.',
  requirement: 'add a sum function',
  status: 'completed',
  tasks: [
    { id: 't1', title: 'Add sum', status: 'passed', attempts: 1, reviewer: 'APPROVE' },
  ],
  files: [{ path: 'src/sum.ts', added: 2, removed: 0 }],
  warnings: [],
  usage: { tokens: 1650, costUsd: 0.011, estimated: false },
  checkpoints: { start: 'cp0', ids: ['cp1'] },
  diff: 'diff --git a/src/sum.ts b/src/sum.ts\n+code',
  diffTruncated: false,
  ...over,
});
const report = (over: Partial<ReportView> = {}): PipelineToWebview => ({
  type: 'pipeline_report',
  runId: 'r1',
  report: reportOf(over),
});

const tab = () => fireEvent.click(screen.getByRole('button', { name: 'Report' }));
const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }));

describe('the Report tab', () => {
  it('has no tab until there is a run', () => {
    open();
    expect(screen.queryByRole('button', { name: 'Report' })).toBeNull();
  });

  it('asks for the report when opened, and shows that it is loading', () => {
    const { send, last } = open();
    send(run());
    tab();
    expect(last()).toEqual({ type: 'pipeline_report', runId: 'r1' });
    expect(screen.getByText('Loading the report…')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Report' }).getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('says the report is written when the run ends while the run works', () => {
    const { send } = open();
    send(run({ status: 'running', finishedAt: undefined }, true));
    tab();
    send({ type: 'pipeline_report', runId: 'r1' });
    expect(screen.getByText('The report is written when the run ends.')).toBeTruthy();
  });

  it('says a finished run has no report, and can check again', () => {
    const { send, last } = open();
    send(run());
    tab();
    send({ type: 'pipeline_report', runId: 'r1' });
    expect(screen.getByText('This run has no report.')).toBeTruthy();
    click('Check again');
    expect(last()).toEqual({ type: 'pipeline_report', runId: 'r1' });
  });

  it('says it could not read the report, and can try again', () => {
    const { send, last } = open();
    send(run());
    tab();
    send({ type: 'pipeline_report', runId: 'r1', failed: true });
    expect(screen.getByRole('alert').textContent).toContain('could not be read');
    click('Try again');
    expect(last()).toEqual({ type: 'pipeline_report', runId: 'r1' });
  });

  it('asks again by itself when the run ends while the tab is open', () => {
    const { send, posted } = open();
    send(run({ status: 'running', finishedAt: undefined }, true));
    tab();
    const before = posted.filter((m) => m.type === 'pipeline_report').length;
    send(run({ status: 'completed' }, false));
    expect(posted.filter((m) => m.type === 'pipeline_report').length).toBe(before + 1);
  });

  it('shows the report: verdict in words, summary, tasks, files, warnings, cost', () => {
    const { send } = open();
    send(run());
    tab();
    send(report());
    expect(screen.getByRole('heading', { name: /Verdict: ✅ VERIFIED/ })).toBeTruthy();
    expect(
      screen.getByText('Every task passed and the final check passed.'),
    ).toBeTruthy();
    expect(screen.getByText('I built sum and the tests pass.')).toBeTruthy();
    const table = screen.getByRole('table');
    expect(table.textContent).toContain('Add sum');
    expect(table.textContent).toContain('APPROVE');
    expect(screen.getByText(/src\/sum.ts \(\+2 −0\)/)).toBeTruthy();
    expect(screen.getByText('No warnings.')).toBeTruthy();
    expect(screen.getByText(/1,650 tokens · \$0\.0110/)).toBeTruthy();
  });

  it.each([
    ['VERIFIED', /✅ VERIFIED/],
    ['PARTIAL', /🟡 PARTIAL/],
    ['UNVERIFIED', /🔴 UNVERIFIED/],
    ['FAILED', /❌ FAILED/],
  ] as const)('says %s with a word and a mark, not colour alone', (verdict, pattern) => {
    const { send } = open();
    send(run());
    tab();
    send(report({ verdict }));
    expect(screen.getByRole('heading', { name: pattern })).toBeTruthy();
  });

  it('lists warnings and an unknown price', () => {
    const { send } = open();
    send(run());
    tab();
    send(
      report({
        warnings: [{ kind: 'tamper', message: 'A test file changed.' }],
        usage: { tokens: 10, costUsd: null, estimated: true },
      }),
    );
    expect(screen.getByText('tamper: A test file changed.')).toBeTruthy();
    expect(screen.getByText(/price unknown \(estimated\)/)).toBeTruthy();
  });

  it('keeps the full diff folded and shows it as plain text', () => {
    const { send } = open();
    send(run());
    tab();
    send(report({ diff: '<img src=x onerror=alert(1)>', diffTruncated: true }));
    const details = screen
      .getByText('Full diff')
      .closest('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.querySelector('img')).toBeNull();
    expect(details.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(details.textContent).toContain('cut because it is very long');
  });

  it('shows text from the report as text, never as markup', () => {
    const { send } = open();
    send(run());
    tab();
    send(report({ summary: '<b>bold</b> <script>x</script>' }));
    expect(screen.getByText('<b>bold</b> <script>x</script>')).toBeTruthy();
    expect(document.querySelector('script')).toBeNull();
  });

  it('opens report.md when Open Markdown is pressed', () => {
    const { send, last } = open();
    send(run());
    tab();
    send(report());
    click('Open Markdown');
    expect(last()).toEqual({ type: 'pipeline_open_report', runId: 'r1' });
  });

  it('copies the summary when Copy summary is pressed, and says so', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const { send } = open();
    send(run());
    tab();
    send(report());
    click('Copy summary');
    await waitFor(() => expect(screen.getByText('Summary copied.')).toBeTruthy());
    expect(writeText).toHaveBeenCalledWith('I built sum and the tests pass.');
  });

  it('says so when the summary cannot be copied', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('no')) },
      configurable: true,
    });
    const { send } = open();
    send(run());
    tab();
    send(report());
    click('Copy summary');
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('could not be copied'),
    );
  });

  it('ignores a report for another run', () => {
    const { send } = open();
    send(run());
    tab();
    send({
      type: 'pipeline_report',
      runId: 'other',
      report: reportOf({ runId: 'other' }),
    });
    expect(screen.getByText('Loading the report…')).toBeTruthy();
  });

  it('goes back to the run, which was kept while the report was shown', () => {
    const { send } = open();
    send(run());
    tab();
    send(report());
    expect(screen.queryByRole('list', { name: 'Tasks' })).toBeNull();
    click('Run');
    expect(screen.getByRole('list', { name: 'Tasks' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /Verdict/ })).toBeNull();
  });

  it('still shows a refused click while the report is open', () => {
    const { send } = open();
    send(run());
    tab();
    send({
      type: 'pipeline_notice',
      level: 'warning',
      text: 'This run has no proof report yet.',
    });
    expect(screen.getByRole('alert').textContent).toContain('no proof report yet');
  });
});
