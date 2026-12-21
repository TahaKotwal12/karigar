// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../webview/src/App';
import type { Bridge } from '../../webview/src/bridge';
import { PipelineScreen } from '../../webview/src/pipeline/PipelineScreen';
import type {
  PipelineToHost,
  PipelineToWebview,
  RunView,
} from '../../webview/src/pipelineProtocol';

afterEach(cleanup);

// ---- a pretend extension ---------------------------------------------------------

function pretend() {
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
  const send = (...messages: PipelineToWebview[]) =>
    act(() => messages.forEach((m) => listeners.forEach((fn) => fn(m))));
  const last = () => posted[posted.length - 1];
  return { bridge, posted, send, last, listeners };
}

function open() {
  const host = pretend();
  render(<PipelineScreen bridge={host.bridge} />);
  return host;
}

const task = (id: string, status = 'pending', attempts = 0) => ({
  id,
  title: `Task ${id}`,
  description: `Do ${id}`,
  doneWhen: ['it works'],
  filesHint: [],
  status,
  attempts,
});

const runOf = (over: Partial<RunView> = {}): RunView => ({
  id: 'r1',
  requirement: 'add a sum function',
  status: 'running',
  plan: {
    testCommand: 'npm test',
    language: 'TS',
    tasks: [task('t1', 'developing'), task('t2')],
    risks: [],
  },
  warnings: [],
  checkpoints: [],
  startedAt: Date.now() - 5_000,
  ...over,
});

const run = (over: Partial<RunView> = {}, active = true): PipelineToWebview => ({
  type: 'pipeline_run',
  run: runOf(over),
  active,
});
const event = (e: Record<string, unknown>): PipelineToWebview => ({
  type: 'pipeline_event',
  runId: 'r1',
  event: e as { type: string },
});
const gate = (kind: string, gateId = 'g1'): PipelineToWebview => ({
  type: 'pipeline_gate',
  runId: 'r1',
  gateId,
  kind,
  message: 'The run needs you.',
});
const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }));

// ---- states ---------------------------------------------------------------------

describe('PipelineScreen states', () => {
  it('asks the extension for the run when it opens, and shows the empty state', () => {
    const { posted } = open();
    expect(posted).toEqual([{ type: 'pipeline_ready' }]);
    expect(screen.getByText(/Describe what you want below/)).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Start pipeline' }).disabled,
    ).toBe(true);
  });

  it('starts a run with the trimmed requirement and shows a loading state', () => {
    const { last, send } = open();
    fireEvent.change(screen.getByLabelText('What should be built?'), {
      target: { value: '  add a sum function  ' },
    });
    click('Start pipeline');
    expect(last()).toEqual({ type: 'pipeline_start', requirement: 'add a sum function' });
    expect(screen.getByText('Starting the run…')).toBeTruthy();
    expect(
      screen.getByLabelText<HTMLTextAreaElement>('What should be built?').disabled,
    ).toBe(true);
    // A refusal ends the loading state and says why.
    send({
      type: 'pipeline_notice',
      level: 'error',
      text: 'No model is set up.',
      fix: 'Open Settings.',
    });
    expect(screen.getByRole('alert').textContent).toContain('No model is set up.');
    expect(screen.getByRole('alert').textContent).toContain('Open Settings.');
    expect(screen.queryByText('Starting the run…')).toBeNull();
  });

  it('shows the planner working while the plan is written', () => {
    const { send } = open();
    send(
      run({ status: 'planning', plan: undefined }),
      event({ type: 'role_started', role: 'planner' }),
    );
    expect(screen.getByText(/The Planner is reading your project/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Planner: … working/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stop run' })).toBeTruthy();
  });

  it('shows interrupted, completed, stopped and failed runs in words', () => {
    const { send } = open();
    send(run({ status: 'running' }, false));
    expect(screen.getByText(/stopped partway/)).toBeTruthy();
    send(run({ status: 'completed', finishedAt: Date.now() }, false));
    expect(screen.getByText('✓ Completed.')).toBeTruthy();
    // A finished run lets a new one start.
    expect(screen.getByRole('button', { name: 'Start pipeline' })).toBeTruthy();
    send(run({ status: 'stopped', finishedAt: Date.now() }, false));
    expect(screen.getByText(/Stopped\. Work already done stays/)).toBeTruthy();
    send(run({ status: 'failed', finishedAt: Date.now() }, false));
    expect(screen.getByText('✗ Failed.')).toBeTruthy();
  });

  it('shows saved warnings', () => {
    const { send } = open();
    send(run({ warnings: [{ kind: 'unverified', message: 'Tests were not run.' }] }));
    expect(screen.getByText('Warning: Tests were not run.')).toBeTruthy();
  });
});

// ---- the stepper and lanes -----------------------------------------------------

function script(send: (...m: PipelineToWebview[]) => void) {
  send(
    run(),
    event({ type: 'role_started', role: 'architect', taskId: 't1' }),
    event({ type: 'message_start', messageId: 'm1', role: 'assistant' }),
    event({ type: 'text_delta', messageId: 'm1', text: 'I will add src/sum.ts.' }),
    event({
      type: 'tool_requested',
      call: { id: 'c1', name: 'read_file', input: { path: 'a.ts' } },
    }),
    event({
      type: 'tool_result',
      toolUseId: 'c1',
      content: 'file words',
      isError: false,
    }),
    event({
      type: 'usage',
      usage: { in: 300, out: 200 },
      meter: { spentUsd: 0.0123, total: { costUsd: 0.0123 } },
    }),
    event({ type: 'role_finished', role: 'architect', taskId: 't1' }),
    event({ type: 'role_started', role: 'developer', taskId: 't1' }),
  );
}

describe('task stepper', () => {
  it('draws every task with five lanes, each with a word for its state', () => {
    const { send } = open();
    script(send);
    const steps = screen.getByRole('list', { name: 'Tasks' });
    expect(
      within(steps).getAllByRole('listitem', { hidden: false }).length,
    ).toBeGreaterThanOrEqual(2);
    for (const role of ['Architect', 'Tester', 'Developer', 'Test run', 'Reviewer']) {
      expect(
        within(steps).getAllByRole('button', { name: new RegExp(`^${role}:`) }),
      ).toHaveLength(2);
    }
    expect(screen.getAllByRole('button', { name: /^Architect: ✓ done/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: /^Developer: … working/ })).toBeTruthy();
    // A first try needs no counting.
    expect(screen.queryByText(/attempt/i)).toBeNull();
  });

  it('shows live totals', () => {
    const { send } = open();
    script(send);
    const totals = screen.getByRole('group', { name: 'Totals for this run' });
    expect(totals.textContent).toContain('500 tokens');
    expect(totals.textContent).toContain('$0.0123');
    expect(totals.textContent).toMatch(/\d+s elapsed/);
  });

  it('shows a lane’s messages and tool cards when it is clicked', () => {
    const { send } = open();
    script(send);
    expect(screen.queryByText(/I will add src\/sum.ts/)).toBeNull();
    const lane = screen.getAllByRole('button', { name: /^Architect:/ })[0] as HTMLElement;
    fireEvent.click(lane);
    expect(lane.getAttribute('aria-pressed')).toBe('true');
    const detail = screen.getByRole('region', { name: /Architect activity/ });
    expect(detail.textContent).toContain('I will add src/sum.ts.');
    expect(detail.textContent).toContain('read_file');
    expect(detail.textContent).toContain('✓ done');
    // Another lane replaces it, and a lane with nothing says so.
    fireEvent.click(
      screen.getAllByRole('button', { name: /^Reviewer:/ })[0] as HTMLElement,
    );
    expect(screen.getByText('Nothing to show yet.')).toBeTruthy();
    expect(screen.queryByText(/I will add src\/sum.ts/)).toBeNull();
  });

  it('shows test runs with their output, and why a failing baseline is fine', () => {
    const { send } = open();
    send(
      run(),
      event({ type: 'role_started', role: 'verify', taskId: 't1' }),
      event({ type: 'verify_started', command: 'npm test' }),
      event({
        type: 'verify_result',
        command: 'npm test',
        passed: false,
        exitCode: 1,
        outputTail: '1 failed',
      }),
    );
    fireEvent.click(
      screen.getAllByRole('button', { name: /^Test run:/ })[0] as HTMLElement,
    );
    const detail = screen.getByRole('region', { name: /activity/ });
    expect(detail.textContent).toContain('npm test');
    expect(detail.textContent).toContain('1 failed');
  });

  it('lets the keyboard reach every lane (they are real buttons)', () => {
    const { send } = open();
    script(send);
    for (const b of screen.getAllByRole('button', { name: /^(Architect|Developer):/ })) {
      expect(b.tagName).toBe('BUTTON');
      expect(b.hasAttribute('disabled')).toBe(false);
    }
  });
});

// ---- gates -----------------------------------------------------------------------

describe('plan gate', () => {
  const planRun = () =>
    run({
      status: 'awaiting_plan_approval',
      plan: {
        testCommand: 'npm test',
        language: 'TS',
        tasks: [task('t1'), task('t2')],
        risks: ['Touches the build'],
      },
      gate: { kind: 'plan_approval' },
    });

  it('cannot be answered until the extension has shown the gate', () => {
    const { send } = open();
    send(planRun());
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Approve plan' }).disabled,
    ).toBe(true);
    send(gate('plan_approval'));
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Approve plan' }).disabled,
    ).toBe(false);
  });

  it('sends the edited plan when approved', () => {
    const { send, last } = open();
    send(planRun(), gate('plan_approval'));
    expect(screen.getByText(/Touches the build/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Task 1 title'), {
      target: { value: 'Add sum' },
    });
    fireEvent.change(screen.getByLabelText(/Task 1 done when/), {
      target: { value: 'sum(1,2) is 3\n\n sum(0,0) is 0 ' },
    });
    click('Remove task 2');
    click('Approve plan');
    const sent = last();
    expect(sent).toMatchObject({ type: 'pipeline_answer', gateId: 'g1' });
    const decision = (sent as Extract<PipelineToHost, { type: 'pipeline_answer' }>)
      .decision as {
      action: string;
      plan: {
        tasks: { id: string; title: string; doneWhen: string[]; status: string }[];
      };
    };
    expect(decision.action).toBe('approve');
    expect(decision.plan.tasks).toHaveLength(1);
    expect(decision.plan.tasks[0]).toMatchObject({
      id: 't1',
      title: 'Add sum',
      doneWhen: ['sum(1,2) is 3', 'sum(0,0) is 0'],
      status: 'pending',
    });
  });

  it('refuses a plan the extension would refuse, and says why', () => {
    const { send } = open();
    send(planRun(), gate('plan_approval'));
    fireEvent.change(screen.getByLabelText('Task 2 title'), { target: { value: '  ' } });
    expect(screen.getByText('Task 2 needs a title.')).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Approve plan' }).disabled,
    ).toBe(true);
    click('Remove task 2');
    click('Remove task 1');
    expect(screen.getByText('The plan needs at least one task.')).toBeTruthy();
  });

  it('adds a task, but never more than eight', () => {
    const { send } = open();
    send(planRun(), gate('plan_approval'));
    for (let i = 0; i < 6; i++) click('Add a task');
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Add a task' }).disabled,
    ).toBe(true);
    expect(screen.getByLabelText('Task 8 title')).toBeTruthy();
  });

  it('moves a task up', () => {
    const { send, last } = open();
    send(planRun(), gate('plan_approval'));
    click('Move task 2 up');
    expect(screen.getByLabelText<HTMLInputElement>('Task 1 title').value).toBe('Task t2');
    click('Approve plan');
    const decision = (last() as Extract<PipelineToHost, { type: 'pipeline_answer' }>)
      .decision as unknown as { plan: { tasks: { id: string }[] } };
    expect(decision.plan.tasks.map((t) => t.id)).toEqual(['t2', 't1']);
  });

  it('sends cancel', () => {
    const { send, last } = open();
    send(planRun(), gate('plan_approval'));
    click('Cancel run');
    expect(last()).toEqual({
      type: 'pipeline_answer',
      gateId: 'g1',
      decision: { action: 'cancel' },
    });
  });
});

describe('inline gates', () => {
  const failed = () =>
    run({
      status: 'awaiting_decision',
      plan: {
        testCommand: 'npm test',
        language: 'TS',
        tasks: [task('t1', 'failed', 3)],
        risks: [],
      },
      gate: {
        kind: 'task_failed',
        taskId: 't1',
        attempts: 3,
        explanation: 'The tests still fail.',
      },
    });
  const answer = (decision: Record<string, unknown>, gateId = 'g1') => ({
    type: 'pipeline_answer',
    gateId,
    decision,
  });

  it.each([
    ['Retry', 'retry'],
    ['Skip', 'skip'],
    ['Stop', 'stop'],
  ])('task failed: %s sends %s', (label, action) => {
    const { send, last } = open();
    send(failed(), gate('task_failed'));
    expect(screen.getByText('The tests still fail.')).toBeTruthy();
    expect(screen.getByText(/Tried 3 time/)).toBeTruthy();
    click(label);
    expect(last()).toEqual(answer({ action }));
  });

  it('task failed: Edit task sends the changes', () => {
    const { send, last } = open();
    send(failed(), gate('task_failed'));
    click('Edit task');
    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Smaller task' },
    });
    fireEvent.change(screen.getByLabelText(/Done when/), { target: { value: 'a\nb' } });
    click('Save changes and try again');
    expect(last()).toEqual(
      answer({
        action: 'edit',
        changes: { title: 'Smaller task', description: 'Do t1', done_when: ['a', 'b'] },
      }),
    );
  });

  it('keeps every button off until the extension has shown the gate', () => {
    const { send, posted } = open();
    send(failed());
    for (const name of ['Retry', 'Edit task', 'Skip', 'Stop']) {
      expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(true);
    }
    expect(posted.filter((m) => m.type === 'pipeline_answer')).toEqual([]);
  });

  it('answers a newer gate with its own id, not the old one', () => {
    const { send, last } = open();
    send(failed(), gate('task_failed', 'g1'));
    click('Skip');
    send(
      run({
        status: 'awaiting_decision',
        plan: {
          testCommand: 'npm test',
          language: 'TS',
          tasks: [task('t1', 'skipped'), task('t2', 'failed', 3)],
          risks: [],
        },
        gate: { kind: 'task_failed', taskId: 't2', attempts: 3, explanation: 'Again.' },
      }),
      gate('task_failed', 'g2'),
    );
    click('Retry');
    expect(last()).toEqual(answer({ action: 'retry' }, 'g2'));
  });

  it.each([
    ['Continue', 'continue'],
    ['Stop', 'stop'],
  ])('budget: %s sends %s', (label, action) => {
    const { send, last } = open();
    send(
      run({
        status: 'awaiting_decision',
        gate: { kind: 'budget', explanation: 'Spent $1.00 of $1.00.' },
      }),
      gate('budget'),
    );
    expect(screen.getByText('Spent $1.00 of $1.00.')).toBeTruthy();
    click(label);
    expect(last()).toEqual(answer({ action }));
  });

  it('test command: sends the typed command, or continues unverified, or stops', () => {
    const { send, last } = open();
    send(
      run({ status: 'awaiting_decision', gate: { kind: 'need_test_command' } }),
      gate('need_test_command'),
    );
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Use this command' })
        .disabled,
    ).toBe(true);
    fireEvent.change(screen.getByLabelText('Test command'), {
      target: { value: ' npm run check ' },
    });
    click('Use this command');
    expect(last()).toEqual(answer({ action: 'command', command: 'npm run check' }));
  });

  it.each([
    ['Continue without tests', 'unverified'],
    ['Stop', 'stop'],
  ])('test command: %s sends %s', (label, action) => {
    const { send, last } = open();
    send(
      run({ status: 'awaiting_decision', gate: { kind: 'need_test_command' } }),
      gate('need_test_command'),
    );
    click(label);
    expect(last()).toEqual(answer({ action }));
  });

  it.each([
    ['Accept', 'accept'],
    ['Restore', 'restore'],
  ])('accept result: %s sends %s', (label, action) => {
    const { send, last } = open();
    send(
      run({
        status: 'awaiting_decision',
        gate: { kind: 'accept_result', summary: '2 of 2 tasks passed.', passed: true },
      }),
      gate('accept_result'),
    );
    expect(screen.getByText('2 of 2 tasks passed.')).toBeTruthy();
    expect(screen.getByText(/The tests passed/)).toBeTruthy();
    click(label);
    expect(last()).toEqual(answer({ action }));
  });
});

describe('approvals inside a run', () => {
  it('shows a waiting tool approval at the top and sends the answer', () => {
    const { send, last } = open();
    send(
      run(),
      event({ type: 'role_started', role: 'developer', taskId: 't1' }),
      event({
        type: 'approval_requested',
        approval: {
          id: 'a1',
          what: 'exec',
          risk: 'exec-other',
          title: 'Run a command',
          command: 'npm install left-pad',
          sensitive: false,
        },
      }),
    );
    const waiting = screen.getByRole('list', { name: 'Waiting for your approval' });
    expect(waiting.textContent).toContain('npm install left-pad');
    fireEvent.click(within(waiting).getByRole('button', { name: /^Approve/ }));
    expect(last()).toMatchObject({ type: 'pipeline_decide', id: 'a1', approved: true });
  });
});

describe('stop', () => {
  it('sends stop while the run is working', () => {
    const { send, last } = open();
    send(run());
    click('Stop run');
    expect(last()).toEqual({ type: 'pipeline_stop' });
  });
});

// ---- inside the whole app -------------------------------------------------------

describe('mode switch', () => {
  it('opens the pipeline only when the host says so, and keeps it while you use the chat', () => {
    const host = pretend();
    render(<App bridge={host.bridge as unknown as Bridge<never>} />);
    // The host decides the mode; here it plays along.
    const hostAnswers = (mode: 'act' | 'pipeline') =>
      act(() =>
        host.listeners.forEach((fn) => fn({ type: 'status', mode, trusted: true })),
      );
    expect(host.posted.some((m) => m.type === 'pipeline_ready')).toBe(false);
    expect(screen.getByRole('button', { name: 'Act' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    click('Pipeline');
    expect(host.posted).toContainEqual({ type: 'set_mode', mode: 'pipeline' });
    hostAnswers('pipeline');
    expect(host.posted.filter((m) => m.type === 'pipeline_ready')).toHaveLength(1);
    expect(screen.getByRole('main', { name: 'Pipeline' })).toBeTruthy();
    host.send(run());
    hostAnswers('act');
    expect(screen.queryByRole('main', { name: 'Pipeline', hidden: false })).toBeNull();
    hostAnswers('pipeline');
    // Still the same run, and it was not asked for again.
    expect(screen.getAllByRole('button', { name: /^Developer:/ })).toHaveLength(2);
    expect(host.posted.filter((m) => m.type === 'pipeline_ready')).toHaveLength(1);
  });
});

describe('review fixes', () => {
  const failedRun = () =>
    run({
      status: 'awaiting_decision',
      plan: {
        testCommand: 'npm test',
        language: 'TS',
        tasks: [task('t1', 'failed', 3)],
        risks: [],
      },
      gate: { kind: 'task_failed', taskId: 't1', attempts: 3, explanation: 'No.' },
    });

  it('sends a gate answer only once, then frees the gate after a refusal', () => {
    const { send, posted } = open();
    send(failedRun(), gate('task_failed'));
    click('Retry');
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Retry' }).disabled,
    ).toBe(true);
    expect(screen.getByText('Answer sent. Waiting for the run…')).toBeTruthy();
    expect(posted.filter((m) => m.type === 'pipeline_answer')).toHaveLength(1);
    send({
      type: 'pipeline_notice',
      level: 'warning',
      text: 'That gate is no longer open.',
    });
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Retry' }).disabled,
    ).toBe(false);
  });

  it('refuses a plan with a title that is too long', () => {
    const { send } = open();
    send(
      run({
        status: 'awaiting_plan_approval',
        plan: { testCommand: null, language: 'TS', tasks: [task('t1')], risks: [] },
        gate: { kind: 'plan_approval' },
      }),
      gate('plan_approval'),
    );
    fireEvent.change(screen.getByLabelText('Task 1 title'), {
      target: { value: 'x'.repeat(2001) },
    });
    expect(screen.getByText(/too long/)).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Approve plan' }).disabled,
    ).toBe(true);
  });

  it('shows a waiting approval once, even when its lane is open', () => {
    const { send } = open();
    send(
      run(),
      event({ type: 'role_started', role: 'developer', taskId: 't1' }),
      event({
        type: 'approval_requested',
        approval: {
          id: 'a1',
          what: 'exec',
          risk: 'exec-other',
          title: 'Run',
          command: 'ls',
          sensitive: false,
        },
      }),
    );
    fireEvent.click(
      screen.getAllByRole('button', { name: /^Developer:/ })[0] as HTMLElement,
    );
    expect(screen.getAllByRole('button', { name: /^Approve/ })).toHaveLength(1);
  });

  it('keeps the requirement text when the start is refused', () => {
    const { send } = open();
    fireEvent.change(screen.getByLabelText('What should be built?'), {
      target: { value: 'build it' },
    });
    click('Start pipeline');
    send({ type: 'pipeline_notice', level: 'error', text: 'No model.' });
    expect(
      screen.getByLabelText<HTMLTextAreaElement>('What should be built?').value,
    ).toBe('build it');
  });
});

// ---- a calm screen -----------------------------------------------------------------

describe('PipelineScreen layout', () => {
  const waiting = (risks: string[] = []) =>
    run({
      status: 'awaiting_plan_approval',
      plan: { testCommand: 'npm test', language: 'TS', tasks: [task('t1')], risks },
      gate: { kind: 'plan_approval' },
    });
  const folds = () => [
    ...document.querySelectorAll<HTMLDetailsElement>('.plan-task details'),
  ];

  it('says in the empty state what the team does and when Act is enough', () => {
    open();
    expect(
      screen.getByRole('list', { name: 'How Pipeline works' }).children,
    ).toHaveLength(4);
    expect(screen.getByText(/For a small change, use Act/)).toBeTruthy();
  });

  it('shows each planned task as words, with its boxes folded away', () => {
    const { send } = open();
    send(waiting(), gate('plan_approval'));
    const [first] = folds();
    expect(first?.open).toBe(false);
    const summary = first?.querySelector('summary')?.textContent;
    expect(summary).toContain('1. Task t1');
    expect(summary).toContain('Do t1');
    // Every check is readable before approving.
    expect(summary).toContain('it works');
  });

  it('opens the boxes of a task that was just added', () => {
    const { send } = open();
    send(waiting(), gate('plan_approval'));
    click('Add a task');
    click('Add a task');
    expect(folds().map((d) => d.open)).toEqual([false, true, true]);
  });

  it('puts Approve plan above the tasks and folds the risks into a list', () => {
    const { send } = open();
    send(waiting(['Slow', 'Case matters']), gate('plan_approval'));
    const approve = screen.getByRole('button', { name: 'Approve plan' });
    const task1 = document.querySelector('.plan-task') as Node;
    expect(approve.compareDocumentPosition(task1)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const risks = screen.getByText('2 risks the planner noticed').closest('details');
    expect(risks?.open).toBe(false);
    expect(risks?.querySelectorAll('li')).toHaveLength(2);
  });

  it('keeps the team steps hidden until the plan is approved', () => {
    const { send } = open();
    send(waiting(), gate('plan_approval'));
    expect(screen.queryByRole('list', { name: 'Tasks' })).toBeNull();
    send(run());
    expect(screen.getByRole('list', { name: 'Tasks' })).toBeTruthy();
  });

  it('draws a step as a mark and a name, with time only while it works', () => {
    const { send } = open();
    script(send);
    const waitingStep = screen.getAllByRole('button', { name: /^Tester:/ })[0];
    expect(waitingStep?.textContent).toBe('○ Tester');
    const working = screen.getByRole('button', { name: /^Developer: … working/ });
    expect(working.textContent).toMatch(/^● Developer\d+s$/);
  });

  it('says in an opened step how often it ran, for how long and on how many tokens', () => {
    const { send } = open();
    script(send);
    const done = screen.getByRole('button', { name: /^Architect: ✓ done/ });
    expect(done.getAttribute('title')).toBeNull();
    fireEvent.click(done);
    const detail = screen.getByRole('region', { name: /Architect activity/ });
    expect(detail.textContent).toMatch(/Ran 1× · \d+s · 500 tokens/);
  });

  it('counts attempts from the second try', () => {
    const { send } = open();
    send(
      run({
        plan: {
          testCommand: 'npm test',
          language: 'TS',
          tasks: [task('t1', 'developing', 2)],
          risks: [],
        },
      }),
    );
    expect(screen.getByText('attempt 2')).toBeTruthy();
  });
});
