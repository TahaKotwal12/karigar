import { describe, expect, it, vi } from 'vitest';
import { PipelineStateError } from '../../../src/core/errors';
import { createPlanner, createPlannerSession } from '../../../src/core/pipeline/planner';
import { defaultRoles } from '../../../src/core/pipeline/roles';
import { FakeProvider, type FakeStep } from '../../../src/core/providers/fake';
import type { TerminalResult } from '../../../src/core/ports';
import type { AgentEvent } from '../../../src/core/types';
import {
  PipelineController,
  type BuiltPipeline,
} from '../../../src/host/pipelineController';
import type { PipelineToWebview } from '../../../webview/src/pipelineProtocol';
import { FakeTerminal } from '../../fakes/fakeTerminal';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';
import {
  FAIL1,
  PASS1,
  architect,
  developer,
  flat,
  makeSession,
  planTurn,
  reviewer,
  tester,
} from '../pipeline/runHarness';

const goodTask = () =>
  flat(architect(), tester(), developer(), reviewer('VERDICT: APPROVE'));

interface Options {
  fs?: InMemoryFileSystem;
  turns: FakeStep[][];
  commands: Partial<TerminalResult>[];
  approvals?: BuiltPipeline['approvals'];
  failBuild?: Error;
  /** The build waits for this. */
  waitFor?: Promise<void>;
  openFile?: (path: string) => Promise<void>;
  trusted?: () => boolean;
}

async function setup(options: Options & { undoing?: () => boolean }) {
  const fs = options.fs ?? new InMemoryFileSystem();
  if (!options.fs) await fs.createDirectory('/ws');
  const provider = new FakeProvider(options.turns);
  const session = makeSession(fs, provider, new FakeTerminal(options.commands));
  const messages: PipelineToWebview[] = [];
  const restored: string[] = [];
  let snapshots = 0;
  const controller = new PipelineController({
    fs,
    storage: '/storage',
    trusted: () => true,
    ...(options.openFile && { openFile: options.openFile }),
    ...(options.trusted && { trusted: options.trusted }),
    ...(options.undoing && { chatUndoing: options.undoing }),
    restore: async (id) => void restored.push(id),
    build: async ({ store, gates, onEvent }) => {
      await options.waitFor;
      if (options.failBuild) throw options.failBuild;
      const planner = createPlanner(createPlannerSession({ ...session, onEvent }));
      return {
        deps: {
          store,
          planner,
          gates,
          roles: defaultRoles(),
          roleDeps: (emit: (event: AgentEvent) => void) => ({ session, onEvent: emit }),
          findTestCommand: async () => 'npm test',
          checkpoints: {
            async snapshot() {
              snapshots += 1;
              return { id: `cp${snapshots}` };
            },
          },
          onEvent,
        },
        ...(options.approvals && { approvals: options.approvals }),
      };
    },
  });
  controller.attach((message) => messages.push(message));
  const gate = () =>
    [...messages]
      .reverse()
      .find(
        (m): m is Extract<PipelineToWebview, { type: 'pipeline_gate' }> =>
          m.type === 'pipeline_gate',
      );
  /** Waits for a gate that is newer than the last one answered. */
  const nextGate = async (kind: string, after = 0) => {
    await vi.waitFor(() => {
      const found = messages
        .slice(after)
        .find((m) => m.type === 'pipeline_gate' && m.kind === kind);
      expect(found).toBeDefined();
    });
    return gate() as NonNullable<ReturnType<typeof gate>>;
  };
  const answer = (g: { gateId: string }, decision: Record<string, unknown>) =>
    controller.receive({ type: 'pipeline_answer', gateId: g.gateId, decision });
  const notices = () =>
    messages.flatMap((m) => (m.type === 'pipeline_notice' ? [m] : []));
  const lastRun = () =>
    [...messages]
      .reverse()
      .find(
        (m): m is Extract<PipelineToWebview, { type: 'pipeline_run' }> =>
          m.type === 'pipeline_run',
      );
  return {
    fs,
    controller,
    messages,
    provider,
    restored,
    gate,
    nextGate,
    answer,
    notices,
    lastRun,
  };
}

const fullRun = () => ({
  turns: flat(planTurn(['Add sum']), goodTask()),
  commands: [FAIL1, PASS1, PASS1],
});

async function finishRun(t: Awaited<ReturnType<typeof setup>>) {
  t.controller.receive({ type: 'pipeline_start', requirement: 'add a sum function' });
  const plan = await t.nextGate('plan_approval');
  t.answer(plan, { action: 'approve' });
  const accept = await t.nextGate('accept_result');
  t.answer(accept, { action: 'accept' });
  await t.controller.idle();
}

describe('PipelineController: a whole run', () => {
  it('shows the plan gate, waits for the answer and completes the run', async () => {
    const t = await setup(fullRun());
    await finishRun(t);
    expect(t.lastRun()).toMatchObject({ active: false, run: { status: 'completed' } });
    const kinds = t.messages.flatMap((m) => (m.type === 'pipeline_gate' ? [m.kind] : []));
    expect(kinds).toEqual(['plan_approval', 'accept_result']);
  });

  it('sends the run after each save, with its events', async () => {
    const t = await setup(fullRun());
    await finishRun(t);
    const statuses = t.messages.flatMap((m) =>
      m.type === 'pipeline_run' ? [m.run.status] : [],
    );
    expect(statuses).toContain('planning');
    expect(statuses).toContain('awaiting_plan_approval');
    expect(statuses).toContain('running');
    const roles = t.messages.flatMap((m) =>
      m.type === 'pipeline_event' && m.event.type === 'role_started'
        ? [(m.event as { role?: string }).role]
        : [],
    );
    expect(roles).toEqual(['architect', 'tester', 'developer', 'reviewer']);
  });

  it('lists the finished run afterwards', async () => {
    const t = await setup(fullRun());
    await finishRun(t);
    t.controller.receive({ type: 'pipeline_list' });
    await vi.waitFor(() => {
      const list = [...t.messages].reverse().find((m) => m.type === 'pipeline_runs');
      expect(list).toMatchObject({
        runs: [{ requirement: 'add a sum function', status: 'completed' }],
      });
    });
  });
});

describe('PipelineController: what the view sends', () => {
  it('ignores messages that are not valid', async () => {
    const t = await setup({ turns: [], commands: [] });
    for (const bad of [
      'start',
      null,
      { type: 'pipeline_start' },
      { type: 'pipeline_start', requirement: '  ' },
      { type: 'pipeline_answer', gateId: 'g', decision: 'approve' },
      { type: 'something_else' },
    ]) {
      t.controller.receive(bad);
    }
    await t.controller.idle();
    expect(t.messages).toEqual([]);
    expect(t.provider.requests).toEqual([]);
  });

  it('refuses a second run while one is going', async () => {
    const t = await setup(fullRun());
    t.controller.receive({ type: 'pipeline_start', requirement: 'one' });
    await t.nextGate('plan_approval');
    t.controller.receive({ type: 'pipeline_start', requirement: 'two' });
    expect(t.notices().at(-1)).toMatchObject({ level: 'warning' });
    t.controller.stop();
    await t.controller.idle();
  });

  it('keeps the gate open for an answer that does not fit it', async () => {
    const t = await setup(fullRun());
    t.controller.receive({ type: 'pipeline_start', requirement: 'x' });
    const plan = await t.nextGate('plan_approval');
    t.answer(plan, { action: 'retry' }); // belongs to another gate
    t.controller.receive({
      type: 'pipeline_answer',
      gateId: 'an-old-gate',
      decision: { action: 'approve' },
    });
    expect(t.notices()).toHaveLength(2);
    expect(t.lastRun()?.run.status).toBe('awaiting_plan_approval');
    t.answer(plan, { action: 'approve' });
    const accept = await t.nextGate('accept_result');
    t.answer(accept, { action: 'accept' });
    await t.controller.idle();
    expect(t.lastRun()?.run.status).toBe('completed');
  });

  it('answers a gate only once', async () => {
    const t = await setup(fullRun());
    t.controller.receive({ type: 'pipeline_start', requirement: 'x' });
    const plan = await t.nextGate('plan_approval');
    t.answer(plan, { action: 'approve' });
    t.answer(plan, { action: 'cancel' }); // too late
    const accept = await t.nextGate('accept_result');
    t.answer(accept, { action: 'accept' });
    await t.controller.idle();
    expect(t.lastRun()?.run.status).toBe('completed');
  });
});

describe('PipelineController: stopping', () => {
  it('stops a run that waits at a gate', async () => {
    const t = await setup(fullRun());
    t.controller.receive({ type: 'pipeline_start', requirement: 'x' });
    await t.nextGate('plan_approval');
    t.controller.receive({ type: 'pipeline_stop' });
    await t.controller.idle();
    expect(t.lastRun()).toMatchObject({ active: false, run: { status: 'stopped' } });
  });

  it('stops a run during a role', async () => {
    const t = await setup(fullRun());
    t.controller.attach((message) => {
      t.messages.push(message);
      if (message.type === 'pipeline_event' && message.event.type === 'role_started') {
        const role = (message.event as { role?: string }).role;
        if (role === 'developer') t.controller.stop();
      }
    });
    t.controller.receive({ type: 'pipeline_start', requirement: 'x' });
    t.answer(await t.nextGate('plan_approval'), { action: 'approve' });
    await t.controller.idle();
    expect(t.lastRun()).toMatchObject({ active: false, run: { status: 'stopped' } });
  });
});

describe('PipelineController: after a reload', () => {
  it('resumes a run that was waiting at its plan gate', async () => {
    const fs = new InMemoryFileSystem();
    await fs.createDirectory('/ws');
    const before = await setup({ fs, ...fullRun() });
    before.controller.receive({ type: 'pipeline_start', requirement: 'x' });
    await before.nextGate('plan_approval');
    const runId = before.lastRun()?.run.id as string;
    // The window is reloaded: nothing was stopped, the old controller is simply gone.

    const after = await setup({ fs, turns: goodTask(), commands: [FAIL1, PASS1, PASS1] });
    after.controller.receive({ type: 'pipeline_resume', runId });
    const plan = await after.nextGate('plan_approval');
    after.answer(plan, { action: 'approve' });
    after.answer(await after.nextGate('accept_result'), { action: 'accept' });
    await after.controller.idle();
    expect(after.lastRun()).toMatchObject({ run: { id: runId, status: 'completed' } });

    before.controller.stop();
    await before.controller.idle();
  });

  it('says so in plain words when the run is not there', async () => {
    const t = await setup({ turns: [], commands: [] });
    t.controller.receive({
      type: 'pipeline_resume',
      runId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
    });
    await vi.waitFor(() => expect(t.notices()).toHaveLength(1));
    expect(t.notices()[0]).toMatchObject({
      level: 'error',
      text: new PipelineStateError('unknown_run').userMessage,
    });
  });

  it('sends the runs, the run on screen and the open gate again when the view reloads', async () => {
    const t = await setup(fullRun());
    t.controller.receive({ type: 'pipeline_start', requirement: 'x' });
    const plan = await t.nextGate('plan_approval');
    const seen = t.messages.length;
    t.controller.receive({ type: 'pipeline_ready' });
    await vi.waitFor(() => {
      const again = t.messages
        .slice(seen)
        .map((m) => m.type)
        .filter((type) => type !== 'pipeline_event');
      expect(again).toEqual(['pipeline_runs', 'pipeline_run', 'pipeline_gate']);
    });
    expect(t.gate()?.gateId).toBe(plan.gateId);
    t.controller.stop();
    await t.controller.idle();
  });
});

describe('PipelineController: replaying events', () => {
  it('sends the stored events again, after the run and before the gate', async () => {
    const t = await setup(fullRun());
    await finishRun(t);
    const seen = t.messages.length;
    t.controller.receive({ type: 'pipeline_ready' });
    await vi.waitFor(() => {
      const again = t.messages.slice(seen);
      expect(again.some((m) => m.type === 'pipeline_event')).toBe(true);
    });
    const again = t.messages.slice(seen);
    const types = again.map((m) => m.type);
    expect(types.indexOf('pipeline_run')).toBeLessThan(types.indexOf('pipeline_event'));
    const roles = again.flatMap((m) =>
      m.type === 'pipeline_event' && m.event.type === 'role_started'
        ? [String(m.event.role)]
        : [],
    );
    expect(roles).toEqual(expect.arrayContaining(['architect', 'developer', 'reviewer']));
  });

  it('keeps going when the stored events cannot be read', async () => {
    const t = await setup(fullRun());
    await finishRun(t);
    vi.spyOn(t.fs, 'readFile').mockRejectedValue(new Error('disk'));
    const seen = t.messages.length;
    t.controller.receive({ type: 'pipeline_ready' });
    await vi.waitFor(() =>
      expect(t.messages.slice(seen).some((m) => m.type === 'pipeline_run')).toBe(true),
    );
  });
});

describe('PipelineController: replay of another run', () => {
  it('fills the lanes of a run from the history when it is resumed', async () => {
    const fs = new InMemoryFileSystem();
    await fs.createDirectory('/ws');
    const before = await setup({ fs, ...fullRun() });
    before.controller.receive({ type: 'pipeline_start', requirement: 'x' });
    const plan = await before.nextGate('plan_approval');
    before.answer(plan, { action: 'approve' });
    await before.nextGate('accept_result');
    const runId = before.lastRun()?.run.id as string;
    before.controller.stop();
    await before.controller.idle();

    // A new window: another controller that has nothing on screen yet.
    const after = await setup({ fs, turns: goodTask(), commands: [FAIL1, PASS1, PASS1] });
    after.controller.receive({ type: 'pipeline_resume', runId });
    await vi.waitFor(() =>
      expect(
        after.messages.some(
          (m) => m.type === 'pipeline_event' && m.event.type === 'role_started',
        ),
      ).toBe(true),
    );
    const types = after.messages.map((m) => m.type);
    expect(types.indexOf('pipeline_run')).toBeLessThan(types.indexOf('pipeline_event'));
    after.controller.stop();
    await after.controller.idle();
  });

  it('sends the gate after the replayed events', async () => {
    const t = await setup(fullRun());
    t.controller.receive({ type: 'pipeline_start', requirement: 'x' });
    await t.nextGate('plan_approval');
    const seen = t.messages.length;
    t.controller.receive({ type: 'pipeline_ready' });
    await vi.waitFor(() =>
      expect(t.messages.slice(seen).some((m) => m.type === 'pipeline_gate')).toBe(true),
    );
    const types = t.messages.slice(seen).map((m) => m.type);
    expect(types[types.length - 1]).toBe('pipeline_gate');
    t.controller.stop();
    await t.controller.idle();
  });
});

describe('PipelineController: the proof report', () => {
  const reports = (t: Awaited<ReturnType<typeof setup>>) =>
    t.messages.flatMap((m) => (m.type === 'pipeline_report' ? [m] : []));

  it('sends the saved report of a finished run', async () => {
    const t = await setup(fullRun());
    await finishRun(t);
    const runId = t.lastRun()?.run.id as string;
    t.controller.receive({ type: 'pipeline_report', runId });
    await vi.waitFor(() => expect(reports(t)).toHaveLength(1));
    const [message] = reports(t);
    expect(message?.report).toMatchObject({ runId });
    expect(['VERIFIED', 'PARTIAL', 'UNVERIFIED', 'FAILED']).toContain(
      message?.report?.verdict,
    );
    expect(message?.failed).toBeUndefined();
  });

  it('says there is no report while the run is still going', async () => {
    const t = await setup(fullRun());
    t.controller.receive({ type: 'pipeline_start', requirement: 'x' });
    await t.nextGate('plan_approval');
    const runId = t.lastRun()?.run.id as string;
    t.controller.receive({ type: 'pipeline_report', runId });
    await vi.waitFor(() => expect(reports(t)).toHaveLength(1));
    expect(reports(t)[0]).toEqual({ type: 'pipeline_report', runId });
    t.controller.stop();
    await t.controller.idle();
  });

  it('says it failed, and does not crash, for an id that is not a run', async () => {
    const t = await setup({ turns: [], commands: [] });
    t.controller.receive({ type: 'pipeline_report', runId: 'not a run id' });
    await vi.waitFor(() => expect(reports(t)).toHaveLength(1));
    expect(reports(t)[0]).toMatchObject({ failed: true });
  });

  it('says it failed when report.json is there but damaged', async () => {
    const t = await setup(fullRun());
    await finishRun(t);
    const runId = t.lastRun()?.run.id as string;
    await t.fs.writeFile(
      `/storage/runs/${runId}/report.json`,
      new TextEncoder().encode('{ not json'),
    );
    t.controller.receive({ type: 'pipeline_report', runId });
    await vi.waitFor(() => expect(reports(t)).toHaveLength(1));
    expect(reports(t)[0]).toMatchObject({ failed: true });
  });

  it('opens report.md of the run in the editor', async () => {
    const opened: string[] = [];
    const t = await setup({ ...fullRun(), openFile: async (p) => void opened.push(p) });
    await finishRun(t);
    const runId = t.lastRun()?.run.id as string;
    t.controller.receive({ type: 'pipeline_open_report', runId });
    await vi.waitFor(() => expect(opened).toHaveLength(1));
    expect(opened[0]).toBe(`/storage/runs/${runId}/report.md`);
  });

  it('tells the person when there is no report to open', async () => {
    const opened: string[] = [];
    const t = await setup({ ...fullRun(), openFile: async (p) => void opened.push(p) });
    t.controller.receive({ type: 'pipeline_start', requirement: 'x' });
    await t.nextGate('plan_approval');
    const runId = t.lastRun()?.run.id as string;
    t.controller.receive({ type: 'pipeline_open_report', runId });
    await vi.waitFor(() => expect(t.notices()).toHaveLength(1));
    expect(t.notices()[0]).toMatchObject({ level: 'warning' });
    expect(t.notices()[0]?.text).toContain('no proof report yet');
    expect(opened).toEqual([]);
    t.controller.stop();
    await t.controller.idle();
  });

  it('opens the newest report for the command, and says false when there is none', async () => {
    const opened: string[] = [];
    const empty = await setup({
      turns: [],
      commands: [],
      openFile: async (p) => void opened.push(p),
    });
    expect(await empty.controller.openLastReport()).toBe('none');
    const t = await setup({ ...fullRun(), openFile: async (p) => void opened.push(p) });
    await finishRun(t);
    const runId = t.lastRun()?.run.id as string;
    expect(await t.controller.openLastReport()).toBe('opened');
    expect(opened).toEqual([`/storage/runs/${runId}/report.md`]);
  });

  it('does not fail when the editor cannot open the file', async () => {
    const t = await setup({
      ...fullRun(),
      openFile: async () => {
        throw new Error('no editor');
      },
    });
    await finishRun(t);
    const runId = t.lastRun()?.run.id as string;
    t.controller.receive({ type: 'pipeline_open_report', runId });
    await vi.waitFor(() => expect(t.notices().length).toBeGreaterThan(0));
    expect(await t.controller.openLastReport()).toBe('failed');
  });
});

describe('PipelineController: going back to a checkpoint', () => {
  it('restores a checkpoint of a finished run', async () => {
    const t = await setup(fullRun());
    await finishRun(t);
    const checkpoint = t.lastRun()?.run.checkpoints[0] as string;
    t.controller.receive({
      type: 'pipeline_restore',
      runId: t.lastRun()?.run.id,
      checkpointId: checkpoint,
    });
    await vi.waitFor(() => expect(t.restored).toEqual([checkpoint]));
    expect(t.notices().at(-1)).toMatchObject({ level: 'info' });
  });

  it('refuses a checkpoint that is not part of the run', async () => {
    const t = await setup(fullRun());
    await finishRun(t);
    t.controller.receive({
      type: 'pipeline_restore',
      runId: t.lastRun()?.run.id,
      checkpointId: 'someone-elses',
    });
    await vi.waitFor(() =>
      expect(t.notices().at(-1)).toMatchObject({ level: 'warning' }),
    );
    expect(t.restored).toEqual([]);
  });

  it('refuses to restore while a run is going', async () => {
    const t = await setup(fullRun());
    t.controller.receive({ type: 'pipeline_start', requirement: 'x' });
    await t.nextGate('plan_approval');
    t.controller.receive({ type: 'pipeline_restore', runId: 'r', checkpointId: 'c' });
    await vi.waitFor(() =>
      expect(t.notices().at(-1)).toMatchObject({ level: 'warning' }),
    );
    expect(t.restored).toEqual([]);
    t.controller.stop();
    await t.controller.idle();
  });
});

describe('PipelineController: problems', () => {
  it('tells the person when the setup is not ready, and can try again', async () => {
    const t = await setup({
      ...fullRun(),
      failBuild: new PipelineStateError('invalid_run'),
    });
    t.controller.receive({ type: 'pipeline_start', requirement: 'x' });
    await t.controller.idle();
    expect(t.notices()[0]).toMatchObject({ level: 'error' });
    t.controller.receive({ type: 'pipeline_start', requirement: 'y' });
    await t.controller.idle();
    expect(t.notices()).toHaveLength(2); // not "already going"
  });

  it('passes a tool approval answer on to the run, and ignores it when there is none', async () => {
    const decide = vi.fn();
    const t = await setup({
      ...fullRun(),
      approvals: {
        decide,
        viewDiff: async () => {},
        summary: () => ({ auto: [], counts: { approved: 0, rejected: 0, auto: 0 } }),
      } as never,
    });
    t.controller.receive({ type: 'pipeline_decide', id: 'a1', approved: true }); // no run yet
    expect(decide).not.toHaveBeenCalled();
    t.controller.receive({ type: 'pipeline_start', requirement: 'x' });
    await t.nextGate('plan_approval');
    t.controller.receive({
      type: 'pipeline_decide',
      id: 'a1',
      approved: false,
      reason: 'no',
    });
    expect(decide).toHaveBeenCalledWith('a1', { approved: false, reason: 'no' });
    t.controller.stop();
    await t.controller.idle();
  });

  it('hides a key in the requirement from every message the view gets', async () => {
    const secret = 'sk-ant-api03-' + 'a'.repeat(40);
    const t = await setup(fullRun());
    t.controller.receive({
      type: 'pipeline_start',
      requirement: `use ${secret} to log in`,
    });
    const plan = await t.nextGate('plan_approval');
    t.controller.receive({ type: 'pipeline_list' });
    await vi.waitFor(() =>
      expect(
        t.messages.some((m) => m.type === 'pipeline_runs' && m.runs.length > 0),
      ).toBe(true),
    );
    t.answer(plan, { action: 'approve' });
    t.answer(await t.nextGate('accept_result'), { action: 'accept' });
    await t.controller.idle();
    expect(JSON.stringify(t.messages)).not.toContain(secret);
    expect(t.lastRun()?.run.requirement).toContain('use ');
  });
});

describe('PipelineController: closing and racing', () => {
  it('lets go of a run that waits at a gate when the view is closed', async () => {
    const t = await setup(fullRun());
    const closed: PipelineToWebview[] = [];
    const detach = t.controller.attach((m) => closed.push(m));
    t.controller.receive({ type: 'pipeline_start', requirement: 'x' });
    await vi.waitFor(() =>
      expect(closed.some((m) => m.type === 'pipeline_gate')).toBe(true),
    );
    detach();
    await t.controller.idle();
    const [run] = await t.controller.store.list();
    expect(run?.status).toBe('awaiting_plan_approval');
    // the place is free again: a new start is not told "already going"
    t.controller.attach((m) => t.messages.push(m));
    t.controller.receive({ type: 'pipeline_start', requirement: 'y' });
    expect(t.notices()).toEqual([]);
    await t.controller.idle();
  });

  it('does nothing when Stop comes while the run is still being built', async () => {
    let release: () => void = () => {};
    const slow = new Promise<void>((resolve) => (release = resolve));
    const t = await setup({ ...fullRun(), waitFor: slow });
    t.controller.receive({ type: 'pipeline_start', requirement: 'x' });
    t.controller.receive({ type: 'pipeline_stop' });
    release();
    await t.controller.idle();
    expect(await t.controller.store.list()).toEqual([]);
    expect(t.provider.requests).toEqual([]);
    // the place is free again
    t.controller.receive({ type: 'pipeline_start', requirement: 'y' });
    await t.nextGate('plan_approval');
    t.controller.stop();
    await t.controller.idle();
  });

  it('lets only one of two quick clicks start a run', async () => {
    const t = await setup(fullRun());
    t.controller.receive({ type: 'pipeline_start', requirement: 'one' });
    t.controller.receive({ type: 'pipeline_start', requirement: 'two' });
    expect(t.notices()).toHaveLength(1);
    await t.nextGate('plan_approval');
    expect(await t.controller.store.list()).toHaveLength(1);
    t.controller.stop();
    await t.controller.idle();
  });

  it('does not let a start slip in while a resume is still loading', async () => {
    const fs = new InMemoryFileSystem();
    await fs.createDirectory('/ws');
    const first = await setup({ fs, ...fullRun() });
    first.controller.receive({ type: 'pipeline_start', requirement: 'x' });
    await first.nextGate('plan_approval');
    const runId = first.lastRun()?.run.id as string;
    const second = await setup({
      fs,
      turns: goodTask(),
      commands: [FAIL1, PASS1, PASS1],
    });
    second.controller.receive({ type: 'pipeline_resume', runId });
    second.controller.receive({ type: 'pipeline_start', requirement: 'other' });
    expect(second.notices()).toHaveLength(1);
    await second.nextGate('plan_approval');
    expect(await second.controller.store.list()).toHaveLength(1);
    second.controller.stop();
    first.controller.stop();
    await second.controller.idle();
    await first.controller.idle();
  });

  it('keeps going when the view throws while a message is sent', async () => {
    const t = await setup(fullRun());
    t.controller.attach(() => {
      throw new Error('webview is gone');
    });
    t.controller.receive({ type: 'pipeline_start', requirement: 'x' });
    await vi.waitFor(async () =>
      expect((await t.controller.store.list())[0]?.status).toBe('awaiting_plan_approval'),
    );
    t.controller.stop();
    await t.controller.idle();
    expect((await t.controller.store.list())[0]?.status).toBe('stopped');
  });

  it('can go back to the checkpoint taken before the run began', async () => {
    const t = await setup(fullRun());
    await finishRun(t);
    const run = t.lastRun()?.run;
    expect(run?.startCheckpoint).toBeDefined();
    t.controller.receive({
      type: 'pipeline_restore',
      runId: run?.id,
      checkpointId: run?.startCheckpoint,
    });
    await vi.waitFor(() => expect(t.restored).toEqual([run?.startCheckpoint]));
  });
});

describe('PipelineController: closing and reloading', () => {
  const closing = {
    'the extension shuts down': (t: Awaited<ReturnType<typeof setup>>) =>
      void t.controller.dispose(),
    'the view goes away': (t: Awaited<ReturnType<typeof setup>>) =>
      t.controller.attach(() => {})(),
  };
  for (const [what, close] of Object.entries(closing)) {
    it(`leaves a run that can be resumed when ${what}`, async () => {
      const t = await setup(fullRun());
      t.controller.receive({ type: 'pipeline_start', requirement: 'x' });
      await t.nextGate('plan_approval');

      close(t);
      await t.controller.idle();

      const [saved] = await t.controller.store.list();
      expect(saved?.status).toBe('awaiting_plan_approval');
    });
  }

  it('ends the run for good when the person presses Stop', async () => {
    const t = await setup(fullRun());
    t.controller.receive({ type: 'pipeline_start', requirement: 'x' });
    await t.nextGate('plan_approval');

    t.controller.receive({ type: 'pipeline_stop' });
    await t.controller.idle();

    expect((await t.controller.store.list())[0]?.status).toBe('stopped');
  });
});

describe('PipelineController: Workspace Trust', () => {
  it('does not start a run in an untrusted folder, and says why', async () => {
    const t = await setup({ ...fullRun(), trusted: () => false });
    t.controller.receive({ type: 'pipeline_start', requirement: 'add a sum function' });
    await vi.waitFor(() => expect(t.notices().length).toBeGreaterThan(0));
    expect(t.notices()[0]?.text).toContain('not trusted');
    expect(t.messages.some((m) => m.type === 'pipeline_gate')).toBe(false);
    expect(t.provider.requests).toHaveLength(0);
  });

  it('does not restore a checkpoint in an untrusted folder', async () => {
    const t = await setup({ ...fullRun(), trusted: () => false });
    t.controller.receive({ type: 'pipeline_restore', runId: 'r1', checkpointId: 'cp1' });
    await vi.waitFor(() => expect(t.notices().length).toBeGreaterThan(0));
    expect(t.restored).toEqual([]);
  });

  it('does not start a run while the chat is putting files back', async () => {
    const t = await setup({ ...fullRun(), undoing: () => true });

    t.controller.receive({ type: 'pipeline_start', requirement: 'x' });
    await t.controller.idle();

    expect(t.notices()[0]?.text).toContain('putting files back');
    expect(t.provider.requests).toHaveLength(0);
  });

  it('runs normally in a trusted folder', async () => {
    const t = await setup({ ...fullRun(), trusted: () => true });
    t.controller.receive({ type: 'pipeline_start', requirement: 'add a sum function' });
    await t.nextGate('plan_approval');
    t.controller.stop();
    await t.controller.idle();
  });
});
