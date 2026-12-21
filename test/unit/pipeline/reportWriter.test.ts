import { describe, expect, it } from 'vitest';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';
import { done } from '../agent/loopSetup';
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

const approve = { action: 'approve' };
const accept = { action: 'accept' };
const goodTask = () =>
  flat(architect(), tester(), developer(), reviewer('VERDICT: APPROVE'));
const text = async (fs: InMemoryFileSystem, path: string) =>
  new TextDecoder().decode(await fs.readFile(path));
const dir = (id: string) => `/storage/runs/${id}`;

const finished = (summary?: ReturnType<typeof done>) =>
  runScenario({
    turns: flat(planTurn(['Add sum']), goodTask(), ...(summary ? [summary] : [])),
    commands: [FAIL1, PASS1, PASS1],
    gates: [approve, accept],
    deps: { diffOf: async () => 'diff --git a/src/sum.ts b/src/sum.ts\n+code' },
  });

describe('the summary', () => {
  it('uses what the summarizer says', async () => {
    const s = await finished(done('I built sum. Please read src/sum.ts yourself.'));
    const report = await s.store.report(s.run.id);
    expect(report?.summary).toBe('I built sum. Please read src/sum.ts yourself.');
    expect(await text(s.fs, `${dir(s.run.id)}/report.md`)).toContain('I built sum');
    expect(report?.verdict).toBe('VERIFIED');
  });

  it('gives the summarizer the facts, including the verdict', async () => {
    const s = await finished(done('ok'));
    const last = s.provider.requests.at(-1);
    const prompt = JSON.stringify(last?.messages[0]);
    expect(prompt).toContain('VERDICT: VERIFIED');
    expect(prompt).toContain('add a sum function');
    expect(prompt).toContain('src/sum.ts (+1 -0)');
  });

  it('writes the fixed text when the model has nothing left to say (it fails)', async () => {
    const s = await finished();
    const report = await s.store.report(s.run.id);
    expect(report?.summary).toContain(
      'The work was proven by tests that Karigar ran itself.',
    );
    expect(s.run.status).toBe('completed');
  });

  it('writes the fixed text when the answer is empty', async () => {
    const s = await finished(done('   '));
    const report = await s.store.report(s.run.id);
    expect(report?.summary).toContain('proven by tests');
  });

  it('counts what the summarizer used in the report, and keeps it out of the run log', async () => {
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), goodTask(), [
        { type: 'usage', in: 50, out: 10 },
        ...done('Short summary.'),
      ]),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
    });
    const report = await s.store.report(s.run.id);
    expect(report?.usage.roles.some((r) => r.role === 'summarizer')).toBe(true);
    expect(s.logged.map((e) => e.type)).not.toContain('usage_summarizer');
    expect(
      s.logged.some((e) => e.type === 'role_started' && e.role === 'summarizer'),
    ).toBe(false);
    expect(s.logged.at(-1)).toEqual({ type: 'run_finished', status: 'completed' });
    // The screen never sees the summarizer either.
    expect(
      s.events.some((e) => e.type === 'role_started' && e.role === 'summarizer'),
    ).toBe(false);
  });
});

describe('saving the report', () => {
  it('saves report.json and report.md when the run completes', async () => {
    const s = await finished(done('Done.'));
    for (const name of ['report.json', 'report.md'])
      expect(await s.fs.stat(`${dir(s.run.id)}/${name}`)).toBeTruthy();
    const json = JSON.parse(await text(s.fs, `${dir(s.run.id)}/report.json`));
    expect(json).toMatchObject({ runId: s.run.id, version: 1, verdict: 'VERIFIED' });
  });

  it('saves a report when the person cancels at the plan gate', async () => {
    const s = await runScenario({
      turns: planTurn(['Add sum']),
      commands: [],
      gates: [{ action: 'cancel' }],
    });
    expect(s.run.status).toBe('stopped');
    const report = await s.store.report(s.run.id);
    expect(report).toMatchObject({
      runId: s.run.id,
      status: 'stopped',
      verdict: 'FAILED',
    });
  });

  it('saves a report when the run fails', async () => {
    const s = await runScenario({
      turns: [done('this is not a plan'), done('still not a plan')],
      commands: [],
      gates: [],
    });
    expect(s.run.status).toBe('failed');
    expect((await s.store.report(s.run.id))?.status).toBe('failed');
  });

  it('still writes the report when only the diff is missing', async () => {
    let asked = 0;
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
      deps: {
        diffOf: async () => {
          asked += 1;
          // The Reviewer gets its diff; the report's own ask fails.
          if (asked > 1) throw new Error('disk');
          return '+ new line';
        },
      },
    });
    expect(s.run.status).toBe('completed');
    expect((await s.store.report(s.run.id))?.diff).toBe('');
  });

  it('keeps the run completed, and says so, when the report cannot be saved', async () => {
    const warnings: string[] = [];
    const fs = new InMemoryFileSystem();
    await fs.createDirectory('/ws');
    const write = fs.writeFile.bind(fs);
    fs.writeFile = async (path, data) => {
      if (path.includes('/report')) throw new Error('disk full');
      await write(path, data);
    };
    const s = await runScenario({
      fs,
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
      deps: { onEvent: (e) => void (e.type === 'warning' && warnings.push(e.message)) },
    });
    expect(s.run.status).toBe('completed');
    expect(warnings.join(' ')).toContain('The proof report could not be written.');
  });

  it('hides a known key in the saved report', async () => {
    const KEY = 'sk-abcdefghijklmnopqrstuvwxyz0123456789';
    const s = await runScenario({
      turns: flat(planTurn(['Add sum']), goodTask(), [done(`I used ${KEY}.`)].flat()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
    });
    const json = await text(s.fs, `${dir(s.run.id)}/report.json`);
    const md = await text(s.fs, `${dir(s.run.id)}/report.md`);
    expect(json).not.toContain(KEY);
    expect(md).not.toContain(KEY);
  });

  it('replaces the report when the store is asked again', async () => {
    const s = await finished(done('First.'));
    const report = await s.store.report(s.run.id);
    await s.store.saveReport(
      s.run.id,
      { ...(report as NonNullable<typeof report>), summary: 'Second.' },
      '# x',
    );
    expect((await s.store.report(s.run.id))?.summary).toBe('Second.');
    expect(await text(s.fs, `${dir(s.run.id)}/report.md`)).toBe('# x');
  });

  it('gives undefined for a run with no report or a damaged one', async () => {
    const s = await finished(done('First.'));
    await s.fs.writeFile(
      `${dir(s.run.id)}/report.json`,
      new TextEncoder().encode('{ not json'),
    );
    expect(await s.store.report(s.run.id)).toBeUndefined();
  });
});

describe('a slow summarizer', () => {
  it('is given up on, and the fixed text is used', async () => {
    const s = await runScenario({
      turns: flat(
        planTurn(['Add sum']),
        goodTask(),
        [[{ type: 'delay', ms: 600_000 }]].flat(),
      ),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
      deps: { summaryTimeoutMs: 30 },
    });
    expect(s.run.status).toBe('completed');
    expect((await s.store.report(s.run.id))?.summary).toContain('proven by tests');
  });
});

describe('after a resume', () => {
  it('writes a missing report for a run that had already ended', async () => {
    const done1 = await finished(done('First.'));
    await done1.fs.delete(`${dir(done1.run.id)}/report.json`);
    await done1.fs.delete(`${dir(done1.run.id)}/report.md`);
    expect(await done1.store.report(done1.run.id)).toBeUndefined();
    const again = await runScenario({
      fs: done1.fs,
      resume: done1.run.id,
      turns: [done('Written after the restart.')],
      commands: [],
      gates: [],
    });
    expect(again.run.status).toBe('completed');
    expect((await again.store.report(done1.run.id))?.summary).toBe(
      'Written after the restart.',
    );
  });

  it('leaves a report that is already there alone', async () => {
    const first = await finished(done('Keep me.'));
    await runScenario({
      fs: first.fs,
      resume: first.run.id,
      turns: [],
      commands: [],
      gates: [],
    });
    expect((await first.store.report(first.run.id))?.summary).toBe('Keep me.');
  });

  it('writes the report again when a resumed run ends', async () => {
    const fs = new InMemoryFileSystem();
    await fs.createDirectory('/ws');
    const first = await runScenario({
      fs,
      turns: flat(planTurn(['Add sum']), goodTask()),
      commands: [FAIL1, PASS1, PASS1],
      gates: [approve, accept],
      crashAfterSaves: 6,
    });
    expect(first.crashed).toBe(true);
    expect(await first.store.report(first.saved.id)).toBeUndefined();
    const second = await runScenario({
      fs,
      resume: first.saved.id,
      turns: flat(goodTask(), [done('After the restart.')].flat()),
      commands: [FAIL1, PASS1, PASS1],
      gates:
        first.saved.status === 'awaiting_plan_approval' ? [approve, accept] : [accept],
    });
    expect(second.run.status).toBe('completed');
    const report = await second.store.report(first.saved.id);
    expect(report).toMatchObject({ runId: first.saved.id, status: 'completed' });
  });
});
