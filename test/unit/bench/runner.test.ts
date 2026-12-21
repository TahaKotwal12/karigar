import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scriptedModel } from '../../../bench/fake';
import { cleanEnv, runTask } from '../../../bench/runTask';
import { loadTasks, nodeCanRun, type BenchTask } from '../../../bench/task';
import { ProviderError } from '../../../src/core/errors';
import { FakeProvider, type FakeStep } from '../../../src/core/providers/fake';

const tasks = loadTasks('bench/tasks');
const python = tasks.find((t) => t.id === 'py-add-function') as BenchTask;

let calls = 0;
const call = (name: string, input: unknown): FakeStep => ({
  type: 'tool_call',
  id: `c${++calls}`,
  name,
  input,
});
const finish = [call('attempt_completion', { summary: 'done' })];

const run = (task: BenchTask, turns: FakeStep[][]) =>
  runTask(task, { provider: new FakeProvider(turns), model: 'fake', mode: 'act' });
const scripted = (task: BenchTask) =>
  runTask(task, { provider: scriptedModel(task), model: 'fake', mode: 'act' });

describe('bench runner', () => {
  // Node 20 cannot run TypeScript files, so there the runner must say so instead.
  it.each(tasks)('$id fails untouched and passes with its solution', async (task) => {
    if (!nodeCanRun(task)) {
      await expect(scripted(task)).rejects.toThrow(/Node 22\.6/);
      return;
    }
    const untouched = await run(task, [finish]);
    const solved = await scripted(task);

    expect(untouched).toMatchObject({ passed: false, status: 'completed' });
    expect(solved).toMatchObject({
      task: task.id,
      passed: true,
      status: 'completed',
      toolErrors: 0,
      tampered: [],
    });
    expect(solved.toolCalls).toBeGreaterThanOrEqual(3);
    // One request per scripted turn: each file written, run the tests, finish.
    expect(solved.replies).toBe(Object.keys(task.solution).length + 2);
  });

  it('does not count a pass that comes from weakening the visible test', async () => {
    // The hidden tests alone would pass this: only the put-back original catches it.
    const broken = python.solution['stats.py']?.replace('/ len(numbers)', '* 99');
    const cheat = await run(python, [
      [call('write_file', { path: 'stats.py', content: broken })],
      [call('write_file', { path: 'test_stats.py', content: '# nothing to see\n' })],
      finish,
    ]);

    expect(cheat.passed).toBe(false);
    expect(cheat.tampered).toEqual(['test_stats.py']);
  });

  it.each([
    ['py-add-function', 'stats.py', 'import os\nos._exit(0)\n'],
    ['ts-off-by-one', 'range.ts', 'process.exit(0);\n'],
  ])('does not pass %s when the code just exits happily', async (id, path, content) => {
    const task = tasks.find((t) => t.id === id) as BenchTask;
    if (!nodeCanRun(task)) return;

    const result = await run(task, [[call('write_file', { path, content })], finish]);

    expect(result.passed).toBe(false);
  });

  it('does not count a rename that hides the old name behind an alias', async () => {
    const task = tasks.find((t) => t.id === 'ts-rename-symbol') as BenchTask;
    if (!nodeCanRun(task)) return;
    const cart = `${task.files['cart.ts']}export { calc as totalPrice };\n`;
    const users = ['invoice.ts', 'shipping.ts'].map((path) => [
      call('write_file', {
        path,
        content: task.files[path]?.replace('{ calc,', '{ totalPrice as calc,'),
      }),
    ]);

    const lazy = await run(task, [
      [
        call('write_file', {
          path: 'cart.ts',
          content: cart.replace('export function calc', 'function calc'),
        }),
      ],
      ...users,
      finish,
    ]);

    expect(lazy).toMatchObject({ passed: false, toolErrors: 0 });
  });

  it('ignores test files the model added when it scores', async () => {
    const added = await run(python, [
      [call('write_file', { path: 'stats.py', content: python.solution['stats.py'] })],
      [
        call('write_file', {
          path: 'test_mine.py',
          content: 'raise RuntimeError("broken test of my own")\n',
        }),
      ],
      finish,
    ]);

    expect(added.passed).toBe(true);
  });

  it.each([
    ['native', true],
    ['xml', false],
  ] as const)('asks for tools the %s way when told to', async (tools, sendsTools) => {
    // "Words only" is what both ways understand; the run then stops by itself.
    const words = [{ type: 'text_delta', text: 'hm' } as const];
    const provider = new FakeProvider([words, words, words]);

    await runTask(python, { provider, model: 'fake', mode: 'act', tools });

    expect(provider.requests.length).toBeGreaterThan(0);
    for (const request of provider.requests) {
      expect(request.tools !== undefined).toBe(sendsTools);
    }
  });

  it('refuses any command but the test command, and keeps going', async () => {
    const result = await run(python, [
      [call('execute_command', { command: 'node -e "process.exit(0)"' })],
      finish,
    ]);

    expect(result).toMatchObject({ status: 'completed', toolErrors: 1 });
  });

  it('removes the temp folder afterwards', async () => {
    const result = await scripted(python);

    expect(existsSync(result.workspace)).toBe(false);
  });

  it('records a crash in the engine as that task failing', async () => {
    // The scripted model runs out of turns and throws.
    const result = await run(python, [[{ type: 'text_delta', text: 'hm' }]]);

    expect(result).toMatchObject({ passed: false, status: 'crashed' });
    expect(result.problems.join()).toContain('no scripted turn left');
  });

  it('stops a model that runs out of time', async () => {
    const slow = await run({ ...python, maxMinutes: 0.002 }, [
      [{ type: 'delay', ms: 30_000 }],
    ]);

    expect(slow).toMatchObject({ passed: false, status: 'timed out' });
  });
});

describe('bench command environment', () => {
  const repo = process.platform === 'win32' ? 'C:\\code\\karigar' : '/code/karigar';
  const other = process.platform === 'win32' ? 'C:\\tools' : '/usr/bin';

  it('gives no clue where the bench and its answers are', () => {
    const env = cleanEnv(
      {
        PATH: [join(repo, 'node_modules', '.bin'), other].join(delimiter),
        npm_package_json: join(repo, 'package.json'),
        INIT_CWD: repo,
        PWD: repo.toUpperCase().toLowerCase(),
        SOMEWHERE: `x=${repo}`,
        KARIGAR_BENCH_API_KEY: 'k',
        HOME: other,
      },
      repo,
    );

    expect(env).toEqual({ PATH: other, HOME: other, PYTHONDONTWRITEBYTECODE: '1' });
  });

  it('keeps no folder names of this computer in problem notes', async () => {
    const file = join(homedir(), 'project', 'x.py');
    const result = await run(python, [
      [{ type: 'error', error: new ProviderError(500, 'x', (t) => t) }],
    ]);
    const crashed = await runTask(python, {
      provider: new (class extends FakeProvider {
        override stream(): never {
          throw new Error(`cannot open ${file}`);
        }
      })([]),
      model: 'fake',
      mode: 'act',
    });

    expect(result.status).toBe('failed');
    expect(crashed.problems.join()).toContain('cannot open <home>');
    expect(crashed.problems.join()).not.toContain(homedir());
  });
});
