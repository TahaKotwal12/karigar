/** The built-in runners of Python and Node, from cut-down copies of their output. */
import { describe, expect, it } from 'vitest';
import { parseTestOutput } from '../../../src/core/pipeline/testOutput';

const RULE = '-'.repeat(70);
const unittestEnd = (ran: string, verdict: string) =>
  `${RULE}\n${ran} in 0.003s\n\n${verdict}\n`;
const loadFailure = (name: string) =>
  `ERROR: ${name} (unittest.loader._FailedTest.${name})\nImportError: Failed to import test module: ${name}\n`;

const nodeEnd = (mark: string, n: Record<string, number>) =>
  ['tests', 'suites', 'pass', 'fail', 'cancelled', 'skipped', 'todo']
    .map((word) => `${mark} ${word} ${n[word] ?? 0}`)
    .join('\n') + `\n${mark} duration_ms 113.8689\n`;

describe('parseTestOutput', () => {
  it('reads a unittest run with every kind of result', () => {
    const verdict =
      'FAILED (failures=1, errors=1, skipped=1, expected failures=1, unexpected successes=1)';

    expect(parseTestOutput(unittestEnd('Ran 6 tests', verdict))).toEqual({
      format: 'unittest',
      passed: 2,
      failed: 3,
      skipped: 1,
      total: 6,
    });
  });

  it.each([
    ['OK', 1, 0, 0],
    ['OK (skipped=1)', 0, 0, 1],
  ])('reads a unittest run ending %j', (verdict, passed, failed, skipped) => {
    const out = unittestEnd('Ran 1 test', verdict);

    expect(parseTestOutput(out)).toMatchObject({ passed, failed, skipped, total: 1 });
  });

  it('reads a unittest run with Windows line endings', () => {
    const out = unittestEnd('Ran 5 tests', 'FAILED (failures=4)').replaceAll(
      '\n',
      '\r\n',
    );

    expect(parseTestOutput(out)).toMatchObject({ passed: 1, failed: 4 });
  });

  it('says a unittest run with no tests ran none', () => {
    const out = unittestEnd('Ran 0 tests', 'NO TESTS RAN');

    expect(parseTestOutput(out)).toMatchObject({ total: 0, failed: 0 });
  });

  it('never goes below zero when subtests fail more often than tests ran', () => {
    const out = unittestEnd('Ran 1 test', 'FAILED (failures=3)');

    expect(parseTestOutput(out)).toMatchObject({ passed: 0, failed: 3, total: 3 });
  });

  it('gives no unittest numbers when only loading the tests failed', () => {
    const out = loadFailure('test_bad') + unittestEnd('Ran 1 test', 'FAILED (errors=1)');

    expect(parseTestOutput(out)).toBeUndefined();
  });

  it('counts unittest failures when some tests did run beside a broken file', () => {
    const out =
      loadFailure('test_bad') +
      unittestEnd('Ran 3 tests', 'FAILED (failures=1, errors=1)');

    expect(parseTestOutput(out)).toMatchObject({ passed: 1, failed: 2 });
  });

  it('is not fooled by a Ran line with no verdict after it', () => {
    expect(parseTestOutput('Ran 5 tests in 0.1s\nthen something else')).toBeUndefined();
  });

  it('reads a pytest run that shows what a unittest run inside it printed', () => {
    const out =
      unittestEnd('Ran 1 test', 'OK') + '===== 1 failed, 5 passed in 0.20s =====\n';

    expect(parseTestOutput(out)).toMatchObject({ format: 'pytest', failed: 1 });
  });

  it.each(['ℹ', '#'])('reads a node test summary marked %s', (mark) => {
    const out = nodeEnd(mark, {
      tests: 7,
      pass: 2,
      fail: 1,
      cancelled: 1,
      skipped: 2,
      todo: 1,
    });

    expect(parseTestOutput(out)).toEqual({
      format: 'node:test',
      passed: 2,
      failed: 2,
      skipped: 3,
      total: 7,
    });
  });

  it('takes the last node summary, not one a test printed', () => {
    const out = nodeEnd('#', { tests: 9, pass: 9 }) + nodeEnd('#', { tests: 2, fail: 2 });

    expect(parseTestOutput(out)).toMatchObject({ passed: 0, failed: 2, total: 2 });
  });

  const specFailure = "✖ a.test.ts (98.2499ms)\n  'test failed'\n";
  const tapFailure = (name: string) =>
    `not ok 1 - ${name}\n  ---\n  duration_ms: 100\n  exitCode: 1\n  signal: ~\n  error: 'test failed'\n  ...\n`;

  it.each([
    [specFailure, 'ℹ'],
    [tapFailure('a.test.ts'), '#'],
    [tapFailure('C:\\\\work\\\\a.test.mjs'), '#'],
  ])('gives no node numbers when a file did not load: %j', (lines, mark) => {
    const out = nodeEnd(mark, { tests: 1, fail: 1 }) + lines;

    expect(parseTestOutput(out)).toBeUndefined();
  });

  it('counts node failures when a test failed beside a file that did not load', () => {
    const out =
      "✖ b.test.ts (98ms)\n  'test failed'\n✖ adds numbers (1ms)\n" +
      nodeEnd('ℹ', { tests: 2, fail: 2 });

    expect(parseTestOutput(out)).toMatchObject({ failed: 2 });
  });
});
