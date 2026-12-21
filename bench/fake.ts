/** The scripted "models" behind `--fake`: they already know the task's solution. */
import { FakeProvider, type FakeStep } from '../src/core/providers/fake';
import type { BenchTask } from './task';

function script() {
  let calls = 0;
  const call = (name: string, input: unknown): FakeStep[] => [
    { type: 'tool_call', id: `fake-${++calls}`, name, input },
  ];
  const write = (files: Record<string, string>) =>
    Object.entries(files).map(([path, content]) => call('write_file', { path, content }));
  const finish = (summary: string) => call('attempt_completion', { summary });
  return { call, write, finish };
}

/** Act mode: write the solution, run the tests, finish. */
export function scriptedModel(task: BenchTask): FakeProvider {
  const { call, write, finish } = script();
  return new FakeProvider([
    ...write(task.solution),
    call('execute_command', { command: task.testCommand }),
    finish('Applied the scripted solution.'),
  ]);
}

export interface TeamOptions {
  /** The Developer's first try writes this over the first solution file. */
  wrongFirst?: string;
  /** Every try writes the wrong version. */
  neverRight?: boolean;
}

/** The tester's own file: the hidden tests under a new name (the fake may know them). */
const testerFile = (task: BenchTask) =>
  task.language === 'python' ? 'test_from_tester.py' : 'from_tester.test.ts';

/**
 * Pipeline mode: planner, architect, tester, developer (with an optional wrong first
 * try), reviewer and the summary at the end.
 */
export function scriptedPipeline(
  task: BenchTask,
  options: TeamOptions = {},
): FakeProvider {
  const { write, finish } = script();
  const [target = 'solution'] = Object.keys(task.solution);
  const plan = JSON.stringify({
    test_command: task.testCommand,
    language: task.language,
    tasks: [
      {
        title: task.title,
        description: task.prompt,
        done_when: ['The tests pass'],
        files_hint: [target],
      },
    ],
    risks: [],
  });
  const tests = testerFile(task);
  const attempt = (files: Record<string, string>) => [
    ...write(files),
    finish('DEV_DONE'),
  ];
  const wrong = options.wrongFirst && { [target]: options.wrongFirst };
  const attempts = !wrong
    ? attempt(task.solution)
    : options.neverRight
      ? [0, 1, 2].flatMap(() => attempt(wrong))
      : [...attempt(wrong), ...attempt(task.solution)];
  return new FakeProvider([
    finish(plan),
    finish(`FILES\n- ${target}`),
    ...write({ [tests]: Object.values(task.hiddenTests).join('\n') }),
    finish(`TESTS_WRITTEN: ${tests}\nEXPECTED_FAILURES: not built yet`),
    ...attempts,
    ...(options.neverRight ? [] : [finish('VERDICT: APPROVE')]),
    finish('A scripted run of the bench.'),
  ]);
}
