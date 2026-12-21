import { describe, expect, it } from 'vitest';
import { AbortedError, PipelineStateError } from '../../../src/core/errors';
import { PAUSE, rewindTask } from '../../../src/core/pipeline/runState';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';
import {
  FAIL1,
  PASS1,
  architect,
  developer,
  flat,
  planTurn,
  reviewer,
  runScenario,
  tester,
} from './runHarness';
import { task } from './taskHarness';

const approve = { action: 'approve' };
const accept = { action: 'accept' };
const goodTask = () =>
  flat(architect(), tester(), developer(), reviewer('VERDICT: APPROVE'));

/** What a restarted program needs to finish, judged from where the run was saved. */
const rest = (status: string, taskDone: boolean) => ({
  turns: status === 'planning' ? flat(planTurn(['Add sum']), goodTask()) : goodTask(),
  commands: taskDone ? [PASS1] : [FAIL1, PASS1, PASS1],
  // the plan gate is only asked again if the run had not got past it
  gates:
    status === 'planning' || status === 'awaiting_plan_approval'
      ? [approve, accept]
      : [accept],
});

async function crashThenResume(saves: number) {
  const fs = new InMemoryFileSystem();
  await fs.createDirectory('/ws');
  const first = await runScenario({
    fs,
    turns: flat(planTurn(['Add sum']), goodTask()),
    commands: [FAIL1, PASS1, PASS1],
    gates: [approve, accept],
    crashAfterSaves: saves,
  });
  if (!first.crashed) return { first };
  const taskDone = first.saved.plan?.tasks.every((t) => t.status === 'passed') ?? false;
  const second = await runScenario({
    fs,
    resume: first.saved.id,
    ...rest(first.saved.status, taskDone),
  });
  return { first, second };
}

describe('resumeRun: a crash at every saved step', () => {
  it('finishes the run whichever step the program died at', async () => {
    let crashes = 0;
    const asked = new Set<string>();
    for (let saves = 1; saves < 200; saves += 1) {
      const { first, second } = await crashThenResume(saves);
      if (!second) break; // the whole run fitted in this many saves
      crashes += 1;
      expect(second.run.id, `after ${saves} saves`).toBe(first.saved.id);
      expect(second.run.status, `after ${saves} saves`).toBe('completed');
      // a question that was open when the program died is asked again, first
      if (first.saved.gate) {
        expect(second.gates.kinds[0], `after ${saves} saves`).toBe(first.saved.gate.kind);
        asked.add(first.saved.gate.kind);
      }
      expect(second.saved.status).toBe('completed');
      expect(second.logged.at(-1)).toEqual({ type: 'run_finished', status: 'completed' });
    }
    expect(crashes).toBeGreaterThan(10);
    expect([...asked].sort()).toEqual(['accept_result', 'plan_approval']);
  });

  it('shows the plan gate again when the program died while it was open', async () => {
    const fs = new InMemoryFileSystem();
    await fs.createDirectory('/ws');
    const first = await runScenario({
      fs,
      turns: planTurn(['Add sum']),
      commands: [],
      gates: [],
      crashAfterSaves: 3,
    });
    expect(first.saved.status).toBe('awaiting_plan_approval');
    const second = await runScenario({
      fs,
      resume: first.saved.id,
      turns: goodTask(),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
    });
    expect(second.gates.kinds[0]).toBe('plan_approval');
    expect(second.run.status).toBe('completed');
    expect(second.provider.requests.length).toBeGreaterThan(0);
  });

  it('starts a role that was running again, and says so', async () => {
    const fs = new InMemoryFileSystem();
    await fs.createDirectory('/ws');
    const first = await runScenario({
      fs,
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
      crashAfterSaves: 8,
    });
    const stage = first.saved.plan?.tasks[0]?.status;
    expect(first.crashed).toBe(true);
    expect(['pending', 'passed']).not.toContain(stage);
    const second = await runScenario({
      fs,
      resume: first.saved.id,
      ...rest(first.saved.status, false),
      gates: [accept],
    });
    expect(second.run.status).toBe('completed');
    expect(second.run.warnings.map((w) => w.message).join(' ')).toContain(
      'started again',
    );
  });

  it('skips a damaged line in events.jsonl and keeps adding to the log', async () => {
    const fs = new InMemoryFileSystem();
    await fs.createDirectory('/ws');
    const first = await runScenario({
      fs,
      turns: planTurn(['Add sum']),
      commands: [],
      gates: [],
      crashAfterSaves: 3,
    });
    const path = `/storage/runs/${first.saved.id}/events.jsonl`;
    const before = new TextDecoder().decode(await fs.readFile(path));
    await fs.writeFile(
      path,
      new TextEncoder().encode(`${before}{"type": "wa\nnot json\n`),
    );
    const second = await runScenario({
      fs,
      resume: first.saved.id,
      turns: goodTask(),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
    });
    expect(second.run.status).toBe('completed');
    expect(second.logged.length).toBeGreaterThan(first.logged.length);
    expect(second.logged.at(-1)).toEqual({ type: 'run_finished', status: 'completed' });
  });
});

describe('resumeRun: runs that cannot be continued', () => {
  it('gives back a finished run unchanged', async () => {
    const fs = new InMemoryFileSystem();
    await fs.createDirectory('/ws');
    const first = await runScenario({
      fs,
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
    });
    const again = await runScenario({
      fs,
      resume: first.run.id,
      turns: [],
      commands: [],
      gates: [],
    });
    expect(again.run).toEqual(first.run);
    expect(again.provider.requests).toEqual([]);
  });

  it('says so in plain words when the run is not there', async () => {
    const fs = new InMemoryFileSystem();
    await fs.createDirectory('/ws');
    await expect(
      runScenario({
        fs,
        resume: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
        turns: [],
        commands: [],
        gates: [],
      }),
    ).rejects.toBeInstanceOf(PipelineStateError);
  });
});

describe('abort', () => {
  const during = async (role: string) => {
    const stop = new AbortController();
    const seen: string[] = [];
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
      signal: stop.signal,
      deps: {
        onEvent: (e) => {
          seen.push(e.type === 'role_started' ? `role:${e.role}` : e.type);
          if (e.type === 'role_started' && e.role === role) stop.abort();
        },
      },
    });
    return { s, seen, at: seen.indexOf(`role:${role}`) };
  };

  for (const role of ['architect', 'tester', 'developer', 'reviewer']) {
    it(`stops cleanly when the person stops during the ${role}`, async () => {
      const { s, seen, at } = await during(role);
      expect(at).toBeGreaterThan(-1);
      expect(s.run.status).toBe('stopped');
      expect(s.saved.status).toBe('stopped');
      expect(s.logged.at(-1)).toEqual({ type: 'run_finished', status: 'stopped' });
      // nothing new was started after the stop
      expect(seen.slice(at + 1).some((t) => t.startsWith('role:'))).toBe(false);
      expect(seen.slice(at + 1)).not.toContain('verify_started');
    });
  }

  it('stops cleanly when the person stops during the test run', async () => {
    const stop = new AbortController();
    const seen: string[] = [];
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
      signal: stop.signal,
      deps: {
        onEvent: (e) => {
          seen.push(e.type === 'role_started' ? `role:${e.role}` : e.type);
          if (
            e.type === 'verify_started' &&
            seen.filter((t) => t === 'verify_started').length === 2
          ) {
            stop.abort();
          }
        },
      },
    });
    expect(s.run.status).toBe('stopped');
    expect(s.saved.status).toBe('stopped');
    expect(seen).not.toContain('role:reviewer');
    // the stop reached the command itself, not only the loop between steps
    expect(s.terminal.requests.at(-1)?.signal?.aborted).toBe(true);
  });

  it('cannot be resumed after the person stopped it', async () => {
    const { s } = await during('developer');
    const again = await runScenario({
      fs: s.fs,
      resume: s.run.id,
      turns: [],
      commands: [],
      gates: [],
    });
    expect(again.run.status).toBe('stopped');
    expect(again.provider.requests).toEqual([]);
  });
});

describe('orchestrator: pausing, when VS Code closes or reloads', () => {
  const pausedAt = async (when: (type: string, role?: string) => boolean) => {
    const pause = new AbortController();
    const fs = new InMemoryFileSystem();
    await fs.createDirectory('/ws');
    const s = await runScenario({
      fs,
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
      signal: pause.signal,
      deps: {
        onEvent: (e) => {
          if (when(e.type, 'role' in e ? e.role : undefined)) pause.abort(PAUSE);
        },
      },
    });
    return { s, fs };
  };

  for (const role of ['planner', 'architect', 'tester', 'developer', 'reviewer']) {
    it(`keeps the run unfinished when paused during the ${role}, and resumes it`, async () => {
      const { s, fs } = await pausedAt(
        // The planner has no role event of its own: pause as the run begins.
        (type, r) =>
          role === 'planner'
            ? type === 'run_started'
            : type === 'role_started' && r === role,
      );

      expect(s.saved.status).not.toBe('stopped');
      expect(s.saved.finishedAt).toBeUndefined();
      // (Each role's agent logs its own end; the run's end would be the last line.)
      expect(s.logged.at(-1)?.type).not.toBe('run_finished');
      expect(s.saved.warnings.map((w) => w.message).join()).not.toMatch(/was stopped/);
      const again = await runScenario({
        fs,
        resume: s.run.id,
        ...rest(s.saved.status, false),
      });
      expect(again.run.status).toBe('completed');
    });
  }
});

describe('orchestrator: resuming at the last question', () => {
  it('runs the final check again before asking whether to accept', async () => {
    const pause = new AbortController();
    const fs = new InMemoryFileSystem();
    await fs.createDirectory('/ws');
    const first = await runScenario({
      fs,
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      signal: pause.signal,
      gates: [
        approve,
        () => {
          pause.abort(PAUSE);
          throw new AbortedError();
        },
      ],
    });
    expect(first.saved.gate?.kind).toBe('accept_result');

    const again = await runScenario({
      fs,
      resume: first.run.id,
      turns: [],
      commands: [FAIL1],
      gates: [accept],
    });

    expect(again.terminal.requests).toHaveLength(1);
    expect(again.gates.asked[0]?.gate).toMatchObject({ passed: false });
  });
});

describe('rewindTask', () => {
  it('sends a task that was in the middle of a step back to pending, keeping its attempts', () => {
    const t = { ...task, status: 'developing' as const, attempts: 2 };
    expect(rewindTask(t)).toMatchObject({ status: 'pending', attempts: 2 });
  });

  it('leaves finished and waiting tasks alone', () => {
    for (const status of ['pending', 'passed', 'skipped', 'failed'] as const) {
      const t = { ...task, status };
      expect(rewindTask(t)).toBe(t);
    }
  });
});
