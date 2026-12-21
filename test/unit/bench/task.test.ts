import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isTestFile, loadTasks, parseTask } from '../../../bench/task';

const good = {
  id: 'x',
  title: 't',
  language: 'python',
  prompt: 'p',
  testCommand: 'python -m unittest',
  maxMinutes: 1,
  testCount: 1,
  files: { 'a.py': '' },
};

describe('bench tasks', () => {
  it('loads every task file, named after its id', () => {
    const files = readdirSync('bench/tasks').map((name) => name.replace('.json', ''));

    const tasks = loadTasks('bench/tasks');

    expect(tasks.map((t) => t.id)).toEqual(files.sort());
    expect(new Set(tasks.map((t) => t.language))).toEqual(
      new Set(['typescript', 'python']),
    );
    for (const task of tasks) {
      expect(Object.keys(task.hiddenTests).length).toBeGreaterThan(0);
      expect(Object.keys(task.solution).length).toBeGreaterThan(0);
      // Each TypeScript test file that merely exits cleanly counts as one pass, so the
      // expected count must be higher than the number of test files.
      const names = Object.keys({ ...task.files, ...task.hiddenTests });
      expect(task.testCount).toBeGreaterThan(names.filter(isTestFile).length);
    }
  });

  it('has the ten starter tasks, five in each language', () => {
    const tasks = loadTasks('bench/tasks');
    const languages = tasks.map((t) => t.language);

    expect(tasks).toHaveLength(10);
    expect(languages.filter((l) => l === 'python')).toHaveLength(5);
    expect(languages.filter((l) => l === 'typescript')).toHaveLength(5);
  });

  it.each(loadTasks('bench/tasks'))('$id expects exactly the tests it has', (task) => {
    const all = Object.entries({ ...task.files, ...task.hiddenTests });
    const tests = all.filter(([path]) => isTestFile(path));
    const one = task.language === 'python' ? /^ +def test_/gm : /^test\(/gm;
    const written = tests.flatMap(([, text]) => text.match(one) ?? []);

    // Lower than this and a task could pass with some tests never run.
    expect(task.testCount).toBe(written.length);
    // The scripted team writes the hidden tests as one file of its own.
    expect(Object.keys(task.hiddenTests)).toHaveLength(1);
  });

  it.each([
    '../outside.py',
    '/etc/passwd',
    'C:\\x.py',
    'a/../../b.py',
    '.env',
    'sub/.env.local',
    '',
  ])('refuses the file path %j', (path) => {
    expect(() => parseTask({ ...good, files: { [path]: 'x' } })).toThrow(/path/i);
    expect(() => parseTask({ ...good, hiddenTests: { [path]: 'x' } })).toThrow(/path/i);
  });

  it('treats test files as test files whatever the letter case', () => {
    expect(['TEST_x.py', 'a/Test_y.PY', 'b.Test.ts'].every(isTestFile)).toBe(true);
  });

  it('refuses a task with a missing or unknown field', () => {
    expect(() => parseTask({ ...good, testCommand: undefined })).toThrow();
    expect(() => parseTask({ ...good, extra: 1 })).toThrow();
  });
});
