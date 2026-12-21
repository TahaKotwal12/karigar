/**
 * The parser against what Python and Node really print, on whatever versions run
 * the tests, so a change of format is noticed.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseTestOutput } from '../../../src/core/pipeline/testOutput';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'karigar-runner-'));
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function output(command: string, args: string[], files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(folder, name), text);
  }
  const run = spawnSync(command, args, { cwd: folder, encoding: 'utf8' });
  return run.stdout + run.stderr;
}

const HEAD =
  "import { describe, it, test } from 'node:test';\nimport assert from 'node:assert';\n";
const node = (reporter: string, files: Record<string, string>) =>
  parseTestOutput(
    output(
      process.execPath,
      ['--test', `--test-reporter=${reporter}`, ...Object.keys(files)],
      files,
    ),
  );

describe.each(['spec', 'tap'])('parseTestOutput on real node:test (%s)', (reporter) => {
  it('counts a failing test beside a passing one', () => {
    const text = `${HEAD}test('a', () => {});\ntest('b', () => assert.equal(1, 2));\n`;

    expect(node(reporter, { 'a.test.mjs': text })).toMatchObject({
      passed: 1,
      failed: 1,
    });
  });

  it.each([
    [
      'a group named after a file',
      "describe('utils.js', () => {\n  it('a', () => assert.equal(1, 2));\n  it('b', () => {});\n});\n",
    ],
    [
      'a test whose name ends in a file name',
      "test('resolves ./lib/index.js', () => assert.equal(1, 2));\ntest('b', () => {});\n",
    ],
  ])('does not mistake %s for a file that did not load', (_, body) => {
    expect(node(reporter, { 'a.test.mjs': HEAD + body })).toMatchObject({
      passed: 1,
      failed: 1,
    });
  });

  it('gives no numbers when the only failure is a file that did not load', () => {
    const files = { 'a.test.mjs': "import './nothing-here.mjs';\n" };

    expect(node(reporter, files)).toBeUndefined();
  });
});

describe('parseTestOutput on real unittest', () => {
  const unittest = (body: string) =>
    parseTestOutput(
      output('python', ['-m', 'unittest', '-v'], {
        'test_a.py': `import unittest\n\n\nclass A(unittest.TestCase):\n${body}`,
      }),
    );
  const passing = '    def test_a(self):\n        pass\n';

  it('counts a failing test beside a passing one', () => {
    const failing = '    def test_b(self):\n        self.fail()\n';

    expect(unittest(passing + failing)).toMatchObject({ passed: 1, failed: 1 });
  });

  it.each(['setUpClass', 'setUpModule'])('gives no numbers when %s crashes', (name) => {
    const crash =
      name === 'setUpClass'
        ? `    @classmethod\n    def setUpClass(cls):\n        raise KeyError()\n\n${passing}`
        : `${passing}\n\ndef setUpModule():\n    raise KeyError()\n`;

    expect(unittest(crash)).toBeUndefined();
  });
});
