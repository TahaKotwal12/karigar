import { describe, expect, it } from 'vitest';
import { PipelineStateError } from '../../../src/core/errors';
import { moveRun } from '../../../src/core/pipeline/runState';
import { RunStore } from '../../../src/core/pipeline/runStore';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';

const enc = (text: string) => new TextEncoder().encode(text);
const dec = (data: Uint8Array) => new TextDecoder().decode(data);
const plan = {
  testCommand: 'npm test',
  language: 'TypeScript',
  risks: [],
  tasks: [
    {
      id: 't1',
      title: 'Add sum',
      description: 'x',
      doneWhen: ['works'],
      filesHint: [],
      status: 'pending' as const,
      attempts: 0,
    },
  ],
};

function make() {
  const fs = new InMemoryFileSystem();
  const store = new RunStore(fs, '/storage', { now: () => 1_000 });
  return { fs, store };
}

describe('RunStore', () => {
  it('creates a run in planning and saves it before returning', async () => {
    const { store, fs } = make();
    const { run } = await store.create('add a sum function');
    expect(run).toMatchObject({ status: 'planning', requirement: 'add a sum function' });
    const saved = JSON.parse(
      dec(await fs.readFile(`/storage/runs/${run.id}/state.json`)),
    );
    expect(saved).toMatchObject({ version: 1, run: { id: run.id, status: 'planning' } });
  });

  it('saves and loads a run with a plan, a gate and warnings', async () => {
    const { store } = make();
    const { run } = await store.create('x');
    const full = {
      ...moveRun(run, 'stopped', 5),
      plan,
      warnings: [{ kind: 'tamper' as const, message: 'm', taskId: 't1' }],
      checkpoints: ['c1'],
    };
    await store.save(full);
    const loaded = await store.load(run.id);
    expect(loaded.run).toEqual(full);
  });

  it('saves gates', async () => {
    const { store } = make();
    const { run } = await store.create('x');
    const waiting = {
      ...run,
      status: 'awaiting_decision' as const,
      gate: { kind: 'task_failed' as const, taskId: 't1', attempts: 3, explanation: 'e' },
    };
    await store.save(waiting);
    expect((await store.load(run.id)).run.gate).toEqual(waiting.gate);
  });

  it('keeps the old state when a crash leaves a half-written temporary file', async () => {
    const { store, fs } = make();
    const { run } = await store.create('x');
    await fs.writeFile(`/storage/runs/${run.id}/state.1.tmp`, enc('{"version":1,"ru'));
    expect((await store.load(run.id)).run.requirement).toBe('x');
  });

  it('writes to a temporary file and renames it into place', async () => {
    const { store, fs } = make();
    const { run } = await store.create('x');
    const steps: string[] = [];
    const write = fs.writeFile.bind(fs);
    const rename = fs.rename.bind(fs);
    fs.writeFile = async (p, d) => {
      steps.push(`write ${p}`);
      await write(p, d);
    };
    fs.rename = async (a, b) => {
      steps.push(`rename ${a} ${b}`);
      await rename(a, b);
    };
    await store.save({ ...run, requirement: 'y' });
    expect(steps).toHaveLength(2);
    expect(steps[1]).toMatch(/rename .*state\.[0-9A-Z]+\.tmp .*state\.json$/);
  });

  it('keeps the old state when saving fails part way', async () => {
    const { store, fs } = make();
    const { run } = await store.create('first');
    fs.rename = async () => {
      throw new Error('disk gone');
    };
    await expect(store.save({ ...run, requirement: 'second' })).rejects.toThrow();
    expect((await store.load(run.id)).run.requirement).toBe('first');
  });

  it('saves in the order asked even when called without waiting', async () => {
    const { store } = make();
    const { run } = await store.create('0');
    const saves = ['1', '2', '3'].map((requirement) =>
      store.save({ ...run, requirement }),
    );
    await Promise.all(saves);
    expect((await store.load(run.id)).run.requirement).toBe('3');
  });

  it.each([
    ['not json', 'not json'],
    ['wrong version', JSON.stringify({ version: 9, run: {} })],
    ['wrong shape', JSON.stringify({ version: 1, run: { id: 'x' } })],
    ['unknown field', JSON.stringify({ version: 1, run: {}, extra: 1 })],
    ['empty', ''],
  ])('says the run is damaged for %s', async (_name, content) => {
    const { store, fs } = make();
    const { run } = await store.create('x');
    await fs.writeFile(`/storage/runs/${run.id}/state.json`, enc(content));
    await expect(store.load(run.id)).rejects.toMatchObject({
      name: 'PipelineStateError',
      code: 'damaged_run',
    });
  });

  it('says the run is damaged when its file holds another run', async () => {
    const { store, fs } = make();
    const a = await store.create('a');
    const b = await store.create('b');
    await fs.writeFile(
      `/storage/runs/${a.run.id}/state.json`,
      await fs.readFile(`/storage/runs/${b.run.id}/state.json`),
    );
    await expect(store.load(a.run.id)).rejects.toMatchObject({ code: 'damaged_run' });
  });

  it('says unknown for a missing run and refuses ids that are not ours', async () => {
    const { store } = make();
    await expect(store.load('0'.repeat(26))).rejects.toMatchObject({
      code: 'unknown_run',
    });
    for (const id of ['../etc', '', 'a/b', '..\\x']) {
      await expect(store.load(id)).rejects.toBeInstanceOf(PipelineStateError);
    }
  });

  it('writes events to events.jsonl and reads them back, skipping a damaged line', async () => {
    const { store, fs } = make();
    const { run, events } = await store.create('x');
    events.write({ type: 'role_started', role: 'architect', taskId: 't1' });
    events.write({ type: 'role_finished', role: 'architect', taskId: 't1' });
    await events.flush();
    const path = `/storage/runs/${run.id}/events.jsonl`;
    const text = dec(await fs.readFile(path));
    await fs.writeFile(path, enc(`${text}{"type":"role_st`));
    expect((await store.events(run.id)).map((e) => e.type)).toEqual([
      'role_started',
      'role_finished',
    ]);
  });

  it('hides secrets in saved events', async () => {
    const { store, fs } = make();
    const { run, events } = await store.create('x');
    events.write({ type: 'warning', message: 'key sk-abcdefghijklmnopqrstuv leaked' });
    await events.flush();
    const text = dec(await fs.readFile(`/storage/runs/${run.id}/events.jsonl`));
    expect(text).not.toContain('sk-abcdefghijklmnopqrstuv');
  });

  it('lists runs newest first and leaves out damaged ones', async () => {
    const fs = new InMemoryFileSystem();
    let time = 1;
    const store = new RunStore(fs, '/storage', { now: () => time++ });
    const a = await store.create('a');
    const b = await store.create('b');
    const c = await store.create('c');
    await fs.writeFile(`/storage/runs/${b.run.id}/state.json`, enc('broken'));
    expect((await store.list()).map((r) => r.requirement)).toEqual(['c', 'a']);
    expect(c.run.id).not.toBe(a.run.id);
  });

  it('lists nothing before any run exists', async () => {
    expect(await make().store.list()).toEqual([]);
  });

  it('handles Windows-style storage paths', async () => {
    const fs = new InMemoryFileSystem();
    const store = new RunStore(fs, 'C:\\Users\\me\\storage');
    const { run } = await store.create('x');
    expect(await fs.stat(`C:/Users/me/storage/runs/${run.id}/state.json`)).toBeDefined();
  });
});

describe('RunStore: what is saved can be read back', () => {
  it('refuses to save a run it could not load again', async () => {
    const { store, fs } = make();
    const { run } = await store.create('ok');
    const tooLong = { ...run, requirement: 'x'.repeat(100_001) };
    await expect(store.save(tooLong)).rejects.toMatchObject({ code: 'invalid_run' });
    const warnings = Array.from({ length: 1_001 }, () => ({
      kind: 'other' as const,
      message: 'm',
    }));
    await expect(store.save({ ...run, warnings })).rejects.toMatchObject({
      code: 'invalid_run',
    });
    expect((await store.load(run.id)).run.requirement).toBe('ok');
    expect(await fs.readDirectory(`/storage/runs/${run.id}`)).toHaveLength(1);
  });

  it('refuses a status that disagrees with its gate', async () => {
    const { store } = make();
    const { run } = await store.create('x');
    await expect(
      store.save({ ...run, status: 'awaiting_decision' }),
    ).rejects.toMatchObject({ code: 'invalid_run' });
    await expect(
      store.save({ ...run, gate: { kind: 'accept_result', summary: 's', passed: true } }),
    ).rejects.toMatchObject({ code: 'invalid_run' });
    await expect(
      store.save({
        ...run,
        status: 'awaiting_decision',
        gate: { kind: 'plan_approval' },
      }),
    ).rejects.toMatchObject({ code: 'invalid_run' });
  });

  it('refuses a finished run without a finish time, and the reverse', async () => {
    const { store } = make();
    const { run } = await store.create('x');
    await expect(store.save({ ...run, status: 'stopped' })).rejects.toMatchObject({
      code: 'invalid_run',
    });
    await expect(store.save({ ...run, finishedAt: 5 })).rejects.toMatchObject({
      code: 'invalid_run',
    });
  });

  it('refuses two tasks with the same id', async () => {
    const { store } = make();
    const { run } = await store.create('x');
    const task = plan.tasks[0]!;
    await expect(
      store.save({ ...run, plan: { ...plan, tasks: [task, { ...task }] } }),
    ).rejects.toMatchObject({ code: 'invalid_run' });
  });

  it('loads as damaged a file that was edited into a disagreement', async () => {
    const { store, fs } = make();
    const { run } = await store.create('x');
    const path = `/storage/runs/${run.id}/state.json`;
    const file = JSON.parse(dec(await fs.readFile(path)));
    file.run.status = 'awaiting_decision';
    await fs.writeFile(path, enc(JSON.stringify(file)));
    await expect(store.load(run.id)).rejects.toMatchObject({ code: 'damaged_run' });
  });

  it('rejects, not throws, for a bad id and leaves no stray file after a failed save', async () => {
    const { store, fs } = make();
    const { run } = await store.create('x');
    await expect(store.save({ ...run, id: '../x' })).rejects.toMatchObject({
      code: 'unknown_run',
    });
    fs.rename = async () => {
      throw new Error('disk gone');
    };
    await expect(store.save({ ...run, requirement: 'y' })).rejects.toThrow();
    const names = (await fs.readDirectory(`/storage/runs/${run.id}`)).map((e) => e.name);
    expect(names).toEqual(['state.json']);
  });
});

describe('RunStore: onSaved', () => {
  it('tells the listener after a create and after each save, never after a refused save', async () => {
    const seen: string[] = [];
    const store = new RunStore(new InMemoryFileSystem(), '/storage', {
      now: () => 1_000,
      onSaved: (run) => seen.push(run.status),
    });
    const { run } = await store.create('x');
    await store.save(moveRun(run, 'stopped', 2_000));
    expect(seen).toEqual(['planning', 'stopped']);
    await expect(
      store.save({ ...run, id: run.id, status: 'awaiting_decision' }),
    ).rejects.toThrow();
    expect(seen).toHaveLength(2);
  });
});

describe('RunStore secrets', () => {
  it('keeps a key out of state.json', async () => {
    const { store, fs } = make();
    // Built from pieces so no scanner mistakes a made-up value for a real key.
    const key = 'sk-' + 'Zq7Rt2Wm5Y'.repeat(3);

    const { run } = await store.create(`call the API with ${key}`);

    const saved = dec(await fs.readFile(`/storage/runs/${run.id}/state.json`));
    expect(saved).not.toContain(key);
    expect((await store.load(run.id)).run.requirement).toBe(
      'call the API with [redacted]',
    );
  });
});

describe('RunStore secrets and resume', () => {
  const saveAndLoad = async (patch: object, redact?: (text: string) => string) => {
    const fs = new InMemoryFileSystem();
    const options = { now: () => 1, ...(redact && { redact }) };
    const store = new RunStore(fs, '/storage', options);
    const { run } = await store.create('x');
    await store.save({ ...run, ...patch });
    return (await store.load(run.id)).run;
  };

  it('forgets a test command that holds a secret, so no broken one is run later', async () => {
    const command = 'API_TOKEN=dummyvalue123 npm test';

    const loaded = await saveAndLoad({
      testCommand: command,
      plan: { ...plan, testCommand: command },
    });

    expect(loaded.testCommand).toBeUndefined();
    expect(loaded.plan?.testCommand).toBeNull();
  });

  it('keeps an ordinary test command', async () => {
    const loaded = await saveAndLoad({ testCommand: 'npm test', plan });

    expect(loaded.testCommand).toBe('npm test');
    expect(loaded.plan?.testCommand).toBe('npm test');
  });

  it('still saves when a saved key is an ordinary word such as a status', async () => {
    const loaded = await saveAndLoad({}, (text) =>
      text.replaceAll('planning', '[redacted]'),
    );

    expect(loaded.status).toBe('planning');
  });

  it('hides keys in the plan, the gate and the warnings', async () => {
    // Built from pieces so no scanner mistakes a made-up value for a real key.
    const key = 'sk-' + 'Zq7Rt2Wm5Y'.repeat(3);

    const loaded = await saveAndLoad({
      status: 'awaiting_decision',
      plan: { ...plan, risks: [key], tasks: [{ ...plan.tasks[0], description: key }] },
      gate: { kind: 'budget', explanation: key },
      warnings: [{ kind: 'other', message: key }],
    });

    expect(JSON.stringify(loaded)).not.toContain(key);
  });
});
