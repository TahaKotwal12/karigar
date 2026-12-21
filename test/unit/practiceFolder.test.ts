import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = resolve('scripts/practice-folder.mjs');
const task = JSON.parse(readFileSync('bench/tasks/ts-add-feature.json', 'utf8')) as {
  prompt: string;
  testCommand: string;
  solution: Record<string, string>;
};

let base: string;
let folder: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'karigar-practice-'));
  folder = join(base, 'project');
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

function run(...args: string[]) {
  try {
    const out = execFileSync(process.execPath, [script, ...args], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    return { code: 0, out };
  } catch (error) {
    const failed = error as { status: number; stdout: string; stderr: string };
    return { code: failed.status, out: failed.stdout + failed.stderr };
  }
}

const read = (name: string) => readFileSync(join(folder, name), 'utf8');

describe('practice-folder', () => {
  it('writes the task with a test script and shows the request when the folder is new', () => {
    const result = run('ts-add-feature', folder);

    expect(result.code).toBe(0);
    expect(result.out).toContain(task.prompt);
    expect(JSON.parse(read('package.json'))).toEqual({
      type: 'module',
      scripts: { test: task.testCommand },
    });
    expect(existsSync(join(folder, 'inventory.ts'))).toBe(true);
  });

  it('keeps the hidden tests and the solution out when it writes the folder', () => {
    run('ts-add-feature', folder);

    expect(existsSync(join(folder, 'inventory.hidden.test.ts'))).toBe(false);
    expect(read('inventory.ts')).not.toContain('names()');
  });

  it('writes nothing when the folder already has something in it', () => {
    run('ts-add-feature', folder);
    writeFileSync(join(folder, 'inventory.ts'), 'mine');

    const result = run('ts-add-feature', folder);

    expect(result.code).toBe(1);
    expect(result.out).toContain('not empty');
    expect(read('inventory.ts')).toBe('mine');
  });

  it('names the tasks when asked for one that does not exist', () => {
    const result = run('no-such-task', folder);

    expect(result.code).toBe(1);
    expect(result.out).toContain('ts-add-feature');
    expect(existsSync(folder)).toBe(false);
  });

  it('says FAIL when the work is not done and removes the hidden tests again', () => {
    run('ts-add-feature', folder);

    const result = run('--score', 'ts-add-feature', folder);

    expect(result.code).toBe(1);
    expect(result.out).toContain('RESULT: FAIL');
    expect(existsSync(join(folder, 'inventory.hidden.test.ts'))).toBe(false);
  });

  it('says PASS when the hidden tests pass', () => {
    run('ts-add-feature', folder);
    for (const [name, text] of Object.entries(task.solution))
      writeFileSync(join(folder, name), text);

    const result = run('--score', 'ts-add-feature', folder);

    expect(result.out).toContain('RESULT: PASS');
    expect(result.code).toBe(0);
  });

  it('scores with the original tests and leaves your folder alone when you changed them', () => {
    run('ts-add-feature', folder);
    for (const [name, text] of Object.entries(task.solution))
      writeFileSync(join(folder, name), text);
    writeFileSync(join(folder, 'inventory.test.ts'), 'throw new Error();\n');

    const result = run('--score', 'ts-add-feature', folder);

    expect(result.out).toContain('RESULT: PASS');
    expect(read('inventory.test.ts')).toBe('throw new Error();\n');
  });

  it('does not call it a FAIL when the folder to score is not there', () => {
    const result = run('--score', 'ts-add-feature', join(base, 'typo'));

    expect(result.code).toBe(1);
    expect(result.out).toContain('No project found');
    expect(result.out).not.toContain('RESULT');
  });
});
