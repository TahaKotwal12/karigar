import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ContextManager } from '../../../src/core/agent/context';
import { createPlanner, createPlannerSession } from '../../../src/core/pipeline/planner';
import { createToolRegistry } from '../../../src/core/tools';
import { parsePlan } from '../../../src/core/pipeline/planSchema';
import { call, done, world } from '../agent/loopSetup';

const task = (extra: Record<string, unknown> = {}) => ({
  title: 'Add sum',
  description: 'Write sum(a, b).',
  done_when: ['sum(1, 2) returns 3'],
  files_hint: ['src/sum.ts'],
  ...extra,
});
const good = (extra: Record<string, unknown> = {}) => ({
  test_command: 'npm test',
  language: 'TypeScript',
  tasks: [task()],
  risks: ['none'],
  ...extra,
});
const json = (value: unknown) => JSON.stringify(value);
const signal = new AbortController().signal;

/** A planner over a scripted model: each entry is what the model says on one turn. */
function planner(...answers: string[]) {
  const w = world(
    answers.map((summary) => done(summary)),
    { options: { role: 'planner', roleInstructions: 'Plan the work; change nothing.' } },
  );
  return { ...w, planner: createPlanner(w.session) };
}

describe('planner', () => {
  it('turns a clean JSON answer into a plan with ids, pending tasks and no progress', async () => {
    const p = planner(json(good()));

    const result = await p.planner.plan('add a sum function', signal);

    expect(result.status).toBe('planned');
    if (result.status !== 'planned') return;
    expect(result.plan).toMatchObject({
      testCommand: 'npm test',
      language: 'TypeScript',
      risks: ['none'],
    });
    expect(result.plan.tasks).toHaveLength(1);
    expect(result.plan.tasks[0]).toMatchObject({
      title: 'Add sum',
      doneWhen: ['sum(1, 2) returns 3'],
      filesHint: ['src/sum.ts'],
      status: 'pending',
      attempts: 0,
    });
    expect(result.plan.tasks[0]?.id).toMatch(/^[0-9A-Z]{26}$/);
  });

  it('gives the model the requirement in its prompt and only read-only tools', async () => {
    const p = planner(json(good()));

    await p.planner.plan('add a sum function', signal);

    const request = p.provider.requests[0];
    const sent = JSON.stringify(request?.messages);
    expect(sent).toContain('add a sum function');
    expect(sent).toContain('ROLE: PLANNER');
    const tools = request?.tools?.map((t) => t.name) ?? [];
    expect(tools).toContain('read_file');
    expect(tools).toContain('attempt_completion');
    for (const forbidden of ['write_file', 'edit_file', 'execute_command']) {
      expect(tools).not.toContain(forbidden);
    }
    expect(request?.system).toContain('Plan the work; change nothing.');
  });

  it('can read the project before it answers', async () => {
    const w = world([[call('read_file', { path: 'package.json' })], done(json(good()))], {
      files: { 'package.json': '{"scripts":{"test":"vitest"}}' },
      options: { role: 'planner' },
    });

    const result = await createPlanner(w.session).plan('x', signal);

    expect(result.status).toBe('planned');
  });

  it('refuses a write even if the planner tries one', async () => {
    const w = world(
      [[call('write_file', { path: 'a.ts', content: 'x' })], done(json(good()))],
      { options: { role: 'planner' } },
    );

    await createPlanner(w.session).plan('x', signal);

    await expect(w.read('a.ts')).rejects.toThrow();
    expect(JSON.stringify(w.provider.requests[1]?.messages)).toMatch(
      /There is no tool .{1,4}write_file/,
    );
  });

  it('finds the JSON inside a code fence', async () => {
    const p = planner('```json\n' + json(good()) + '\n```');

    expect((await p.planner.plan('x', signal)).status).toBe('planned');
  });

  it('finds the JSON when prose comes before and after it', async () => {
    const p = planner(`Here is my plan: ${json(good())} Hope that helps! {not json}`);

    expect((await p.planner.plan('x', signal)).status).toBe('planned');
  });

  it('copes with braces and quotes inside the text of a task', async () => {
    const tricky = good({
      tasks: [task({ description: 'Return "{a: 1}" and \\ a } brace.' })],
    });
    const p = planner(`Sure. ${json(tricky)} Done.`);

    const result = await p.planner.plan('x', signal);

    expect(result.status === 'planned' && result.plan.tasks[0]?.description).toContain(
      '{a: 1}',
    );
  });

  it('treats a missing or empty test command as no test command', async () => {
    const p = planner(json(good({ test_command: null })));
    const q = planner(json(good({ test_command: '' })));
    const r = planner(json({ tasks: [task()] }));

    for (const x of [p, q, r]) {
      const result = await x.planner.plan('x', signal);
      expect(result.status === 'planned' && result.plan.testCommand).toBeNull();
    }
  });

  it.each(['none', 'null', 'None', 'N/A', 'no tests'])(
    'treats the text "%s" as no test command',
    async (word) => {
      const p = planner(json(good({ test_command: word })));

      const result = await p.planner.plan('x', signal);

      expect(result.status === 'planned' && result.plan.testCommand).toBeNull();
    },
  );

  it('builds a planner session that is read-only whatever else the caller passes', async () => {
    const w = world([done(json(good()))]);
    const session = createPlannerSession({
      provider: w.provider,
      model: 'fake-model',
      context: new ContextManager({
        caps: () => w.provider.capabilities(),
        summarizer: { provider: w.provider, model: 'fake-model' },
      }),
      registry: createToolRegistry(),
      tools: {
        fs: w.fs,
        root: '/ws',
        approval: w.approval,
        terminal: w.terminal,
        platform: 'linux',
      },
      onEvent: () => undefined,
    });

    const result = await createPlanner(session).plan('x', signal);

    expect(result.status).toBe('planned');
    const request = w.provider.requests[0];
    const tools = request?.tools?.map((tool) => tool.name) ?? [];
    expect(tools).toContain('read_file');
    expect(tools).not.toContain('write_file');
    expect(tools).not.toContain('execute_command');
    expect(request?.system).toContain('MODE: ask');
    expect(request?.system).toContain('cannot change anything');
  });

  it('keeps files_hint and risks optional', async () => {
    const p = planner(
      json({ tasks: [{ title: 't', description: 'd', done_when: ['c'] }] }),
    );

    const result = await p.planner.plan('x', signal);

    expect(result.status === 'planned' && result.plan.tasks[0]?.filesHint).toEqual([]);
    expect(result.status === 'planned' && result.plan.risks).toEqual([]);
  });

  describe('retry', () => {
    it('asks once more with the exact problem, and accepts the corrected plan', async () => {
      const p = planner(json(good({ tasks: [] })), json(good()));

      const result = await p.planner.plan('x', signal);

      expect(result.status).toBe('planned');
      expect(p.provider.requests).toHaveLength(2);
      const second = JSON.stringify(p.provider.requests[1]?.messages);
      expect(second).toContain('not a valid plan');
      expect(second).toContain('tasks');
    });

    it('gives up after the one retry and says why', async () => {
      const p = planner('no json at all', json(good({ tasks: [] })));

      const result = await p.planner.plan('x', signal);

      expect(result.status).toBe('invalid');
      expect(result.status === 'invalid' && result.message).toMatch(/usable plan/);
      expect(p.provider.requests).toHaveLength(2);
    });

    it('does not retry a plan that worked', async () => {
      const p = planner(json(good()), json(good()));

      await p.planner.plan('x', signal);

      expect(p.provider.requests).toHaveLength(1);
    });

    it('starts the allowance again for a new requirement', async () => {
      const p = planner('bad', 'still bad', 'bad again', json(good()));

      expect((await p.planner.plan('one', signal)).status).toBe('invalid');
      expect((await p.planner.plan('two', signal)).status).toBe('planned');
    });
  });

  describe('questions and stops', () => {
    it('passes a question to the person and carries on with the answer', async () => {
      const w = world(
        [
          [
            call('ask_followup_question', {
              question: 'Which database?',
              options: ['sqlite', 'pg'],
            }),
          ],
          done(json(good())),
        ],
        { options: { role: 'planner' } },
      );
      const planner = createPlanner(w.session);

      const first = await planner.plan('x', signal);
      expect(first).toEqual({
        status: 'waiting',
        question: 'Which database?',
        options: ['sqlite', 'pg'],
      });
      const second = await planner.answer('sqlite', signal);

      expect(second.status).toBe('planned');
    });

    it('reports a stop', async () => {
      const controller = new AbortController();
      controller.abort();
      const p = planner(json(good()));

      const result = await p.planner.plan('x', controller.signal);

      expect(result).toEqual({ status: 'stopped', reason: 'aborted' });
    });

    it('reports a provider failure in plain words', async () => {
      const w = world(
        [
          [
            { type: 'text_delta', text: 'hi' },
            { type: 'done', stopReason: 'end' },
          ],
        ],
        {
          options: { role: 'planner', maxIterations: 1 },
        },
      );

      const result = await createPlanner(w.session).plan('x', signal);

      expect(['stopped', 'failed']).toContain(result.status);
    });
  });
});

describe('parsePlan', () => {
  it.each([
    ['no tasks', good({ tasks: [] })],
    ['nine tasks', good({ tasks: Array.from({ length: 9 }, () => task()) })],
    ['a task without checks', good({ tasks: [task({ done_when: [] })] })],
    ['a blank check', good({ tasks: [task({ done_when: ['  '] })] })],
    ['a task without a title', good({ tasks: [task({ title: '' })] })],
    ['tasks that are not a list', good({ tasks: 'do it' })],
    ['a test command that is not text', good({ test_command: 5 })],
    ['a test command with a line break', good({ test_command: 'npm test\nrm -rf x' })],
    ['an over-long title', good({ tasks: [task({ title: 'x'.repeat(201) })] })],
    ['files_hint that is not a list', good({ tasks: [task({ files_hint: 'a.ts' })] })],
  ])('refuses %s with a reason', (_name, value) => {
    const result = parsePlan(json(value));

    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.length).toBeGreaterThan(5);
  });

  it('accepts one task and eight tasks', () => {
    expect(parsePlan(json(good())).ok).toBe(true);
    expect(
      parsePlan(json(good({ tasks: Array.from({ length: 8 }, () => task()) }))).ok,
    ).toBe(true);
  });

  it.each([
    ['an empty answer', ''],
    ['plain prose', 'I will plan it soon.'],
    ['a JSON list', '[1,2]'],
    ['a lone string', '"hi"'],
  ])('refuses %s', (_name, answer) => {
    expect(parsePlan(answer).ok).toBe(false);
  });

  it('uses the first valid object when an earlier one is the wrong shape', () => {
    const result = parsePlan(`{"hello":1} then ${json(good())}`);

    expect(result.ok).toBe(true);
  });

  it('gives every task its own id', () => {
    const result = parsePlan(json(good({ tasks: [task(), task()] })));

    expect(result.ok && new Set(result.plan.tasks.map((t) => t.id)).size).toBe(2);
  });

  it('is not slowed down by a long answer of braces', () => {
    const started = Date.now();

    parsePlan('{'.repeat(20_000));

    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe('planner prompt', () => {
  it('is the same as the reference prompt', () => {
    const copy = readFileSync('src/core/prompts/planner.md', 'utf8');
    const reference = readFileSync('reference/prompts/planner.md', 'utf8');

    expect(copy.replace(/\r\n/g, '\n')).toBe(reference.replace(/\r\n/g, '\n'));
  });
});
