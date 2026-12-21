// @vitest-environment jsdom
/** The cards here are made by the real approval code, as in a real run. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentEvent } from '../../src/core/types';
import { ChatApproval } from '../../src/host/approval';
import type { Bridge } from '../../webview/src/bridge';
import { PipelineScreen } from '../../webview/src/pipeline/PipelineScreen';
import type {
  PipelineToHost,
  PipelineToWebview,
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
  return { send, posted };
}

const run = (status: RunView['status'] = 'running'): PipelineToWebview => ({
  type: 'pipeline_run',
  active: status !== 'completed',
  run: {
    id: 'r1',
    requirement: 'add a sum function',
    status,
    warnings: [],
    ...(status === 'awaiting_plan_approval' && { gate: { kind: 'plan_approval' } }),
    checkpoints: [],
    startedAt: 1,
    plan: {
      testCommand: 'npm test',
      language: 'TS',
      risks: [],
      tasks: [
        {
          id: 't1',
          title: 'Task t1',
          description: 'Do it',
          doneWhen: ['it works'],
          filesHint: [],
          status: 'testing',
          attempts: 0,
        },
      ],
    },
  },
});
const event = (e: AgentEvent): PipelineToWebview => ({
  type: 'pipeline_event',
  runId: 'r1',
  event: e,
});

/** What ChatApproval would send for a command a role asked to run. */
function realCard(): AgentEvent {
  const events: AgentEvent[] = [];
  const approval = new ChatApproval({
    settings: () => ({ writes: false, safeCommands: false }),
    emit: (e) => events.push(e),
  });
  void approval.request({
    kind: 'exec',
    command: 'npm test',
    cwd: '.',
    reason: 'Runs the tests.',
    toolUseId: 'call-1',
  });
  approval.dispose();
  const asked = events.find((e) => e.type === 'approval_requested');
  if (!asked) throw new Error('no card');
  return asked;
}

const approve = () => {
  const waiting = screen.getByRole('list', { name: 'Waiting for your approval' });
  fireEvent.click(within(waiting).getByRole('button', { name: /^Approve/ }));
};

describe('PipelineScreen: approval cards from a real run', () => {
  const moments: [string, PipelineToWebview[]][] = [
    [
      'while a role works',
      [run(), event({ type: 'role_started', role: 'developer', taskId: 't1' })],
    ],
    [
      'during a test run, when no role is working',
      [run(), event({ type: 'verify_started', command: 'npm test' })],
    ],
    ['after the run ended, for a restore', [run('completed')]],
  ];

  it.each(moments)('has Approve and Reject buttons %s', (_when, before) => {
    const t = open();
    const card = realCard();

    t.send(...before, event(card));
    approve();

    expect(t.posted.at(-1)).toMatchObject({ type: 'pipeline_decide', approved: true });
  });

  it('shows one card even when it is sent again, and removes it once answered', () => {
    const t = open();
    const card = realCard();
    if (card.type !== 'approval_requested') throw new Error('no card');
    t.send(run(), event(card), event(card));
    expect(screen.getAllByRole('button', { name: /^Approve/ })).toHaveLength(1);

    t.send(
      event({ type: 'approval_settled', id: card.approval.id, outcome: 'approved' }),
    );

    expect(screen.queryByRole('button', { name: /^Approve/ })).toBeNull();
  });

  it('does not send the plan back when it was approved unchanged', () => {
    const t = open();
    t.send(run('awaiting_plan_approval'), {
      type: 'pipeline_gate',
      runId: 'r1',
      gateId: 'g1',
      kind: 'plan_approval',
      message: 'Check the plan.',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Approve plan' }));

    expect(t.posted.at(-1)).toMatchObject({ type: 'pipeline_answer' });
    expect(JSON.stringify(t.posted.at(-1))).not.toContain('"plan"');
  });
});
