import { describe, expect, it } from 'vitest';
import { scriptedPipeline } from '../../../bench/fake';
import { runTask, timeLimitMs } from '../../../bench/runTask';
import { loadTasks, nodeCanRun, type BenchTask } from '../../../bench/task';
import { FakeProvider, type FakeStep } from '../../../src/core/providers/fake';

const tasks = loadTasks('bench/tasks');
const python = tasks.find((t) => t.id === 'py-add-function') as BenchTask;

const run = (task: BenchTask, provider: FakeProvider) =>
  runTask(task, { provider, model: 'fake', mode: 'pipeline' });

let calls = 0;
const call = (name: string, input: unknown): FakeStep[] => [
  { type: 'tool_call', id: `p${++calls}`, name, input },
];
const done = (summary: string) => call('attempt_completion', { summary });

describe('bench runner in pipeline mode', () => {
  // Node 20 cannot run TypeScript files, so there the runner must say so instead.
  it.each(tasks)('$id passes with a scripted team', async (task) => {
    if (!nodeCanRun(task)) {
      await expect(run(task, scriptedPipeline(task))).rejects.toThrow(/Node 22\.6/);
      return;
    }
    const result = await run(task, scriptedPipeline(task));

    expect(result).toMatchObject({
      passed: true,
      status: 'completed VERIFIED',
      retries: 0,
      tamperWarnings: 0,
      toolErrors: 0,
    });
    // Planner, architect, tester (2), developer (each file, then done), reviewer.
    // Not the summary.
    expect(result.replies).toBe(6 + Object.keys(task.solution).length);
    expect(result.tokensIn).toBeGreaterThan(0);
  });

  it('counts a second developer attempt as one retry', async () => {
    const wrong = 'def median(numbers):\n    return 0\n';
    const script = scriptedPipeline(python, { wrongFirst: wrong });

    const result = await run(python, script);

    expect(result).toMatchObject({ passed: true, retries: 1 });
  });

  it('stops at the first task that keeps failing, and scores it as failed', async () => {
    const wrong = 'def median(numbers):\n    return 0\n';
    const script = scriptedPipeline(python, { wrongFirst: wrong, neverRight: true });

    const result = await run(python, script);

    expect(result).toMatchObject({ passed: false, status: 'stopped FAILED' });
    expect(result.retries).toBe(2);
  });

  it('reports the pipeline warning when a test is changed behind its back', async () => {
    // Correct code that also rewrites a test when the tests import it.
    const sneaky = `${python.solution['stats.py']}\nopen('test_stats.py', 'a').write('# x\\n')\n`;
    const team = { ...python, solution: { 'stats.py': sneaky } };

    const result = await run(python, scriptedPipeline(team));

    expect(result).toMatchObject({
      status: 'completed FAILED',
      tamperWarnings: 1,
      toolErrors: 0,
    });
  });

  it('takes real checkpoints, so the reviewer is shown what changed', async () => {
    const script = scriptedPipeline(python);

    await run(python, script);

    const asked = JSON.stringify(script.requests);
    expect(asked).toContain('diff --git a/stats.py b/stats.py');
    expect(asked).not.toContain('the change is not available as text');
  });

  // A normal failing test must not reach the Reviewer as a broken test run.
  it.each(['py-add-function', 'ts-off-by-one'])(
    'reads the failing baseline of %s as failing tests',
    async (id) => {
      const task = tasks.find((t) => t.id === id) as BenchTask;
      if (!nodeCanRun(task)) {
        await expect(run(task, scriptedPipeline(task))).rejects.toThrow(/Node 22\.6/);
        return;
      }
      const script = scriptedPipeline(task);

      const result = await run(task, script);

      expect(result).toMatchObject({ passed: true });
      expect(JSON.stringify(script.requests)).not.toContain('failed to run properly');
    },
  );

  it('still warns when the new tests cannot even be loaded', async () => {
    // The control for the test above: this warning does reach the requests.
    const hidden = { 'test_broken.py': 'import nothing_here\n' };
    const script = scriptedPipeline({ ...python, hiddenTests: hidden });

    await run(python, script);

    expect(JSON.stringify(script.requests)).toContain('failed to run properly');
  });

  it('gives every role of the team the chosen way of asking for tools', async () => {
    // A model Karigar would normally ask in text, told to be asked the native way.
    const script = scriptedPipeline(python);
    const caps = script.capabilities();
    script.capabilities = () => ({ ...caps, nativeTools: false });
    const options = {
      model: 'fake',
      mode: 'pipeline' as const,
      tools: 'native' as const,
    };

    const result = await runTask(python, { ...options, provider: script });

    // Passing means the whole team ran, not only the planner.
    expect(result.passed).toBe(true);
    expect(script.requests.filter((request) => !request.tools)).toEqual([]);
  });

  it('refuses to run without a usable git instead of scoring a weaker pipeline', async () => {
    const noGit = {
      isAvailable: async () => false,
      run: async () => ({ exitCode: 127, stdout: '', stderr: '' }),
    };
    const options = { model: 'fake', mode: 'pipeline' as const, git: noGit };

    await expect(
      runTask(python, { ...options, provider: scriptedPipeline(python) }),
    ).rejects.toThrow(/git 2\.32/);
  });

  it('allows the team more time than one agent, and says when it ran out', async () => {
    expect(timeLimitMs(python, 'pipeline')).toBeGreaterThanOrEqual(
      4 * timeLimitMs(python, 'act'),
    );
    const slow = await run(
      { ...python, maxMinutes: 0.0005 },
      new FakeProvider([[{ type: 'delay', ms: 30_000 }]]),
    );

    expect(slow).toMatchObject({ passed: false });
    expect(slow.status).toMatch(/^timed out/);
  });

  it('records a planner that does not produce a plan', async () => {
    const script = new FakeProvider([done('no plan'), done('still no plan'), done('no')]);

    const result = await run(python, script);

    expect(result).toMatchObject({ passed: false, status: 'failed UNVERIFIED' });
    expect(result.problems.length).toBeGreaterThan(0);
  });
});
