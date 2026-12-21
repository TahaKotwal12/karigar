import { describe, expect, it } from 'vitest';
import { parseTestOutput } from '../../../src/core/pipeline/testOutput';

describe('parseTestOutput', () => {
  it('reads vitest summaries', () => {
    const out =
      ' Test Files  1 failed | 2 passed (3)\n      Tests  1 failed | 5 passed | 2 skipped (8)\n';
    expect(parseTestOutput(out)).toEqual({
      format: 'vitest/jest',
      passed: 5,
      failed: 1,
      skipped: 2,
      total: 8,
    });
  });

  it('reads jest summaries', () => {
    const out =
      'Test Suites: 1 passed, 1 total\nTests:       1 failed, 1 skipped, 2 passed, 4 total\nSnapshots:   0 total';
    expect(parseTestOutput(out)).toMatchObject({
      passed: 2,
      failed: 1,
      skipped: 1,
      total: 4,
    });
  });

  it('counts todo tests as skipped', () => {
    expect(parseTestOutput('Tests  3 passed | 1 todo (4)')).toMatchObject({
      passed: 3,
      skipped: 1,
      total: 4,
    });
  });

  it('reads pytest summaries, counting errors as failures', () => {
    const out = '===== 1 failed, 2 passed, 1 skipped, 1 error in 0.12s =====';
    expect(parseTestOutput(out)).toEqual({
      format: 'pytest',
      passed: 2,
      failed: 2,
      skipped: 1,
      total: 5,
    });
    expect(parseTestOutput('============ 3 passed in 0.01s ============')).toMatchObject({
      passed: 3,
      failed: 0,
      total: 3,
    });
  });

  it('reads the quiet pytest summary', () => {
    expect(parseTestOutput('2 passed, 1 warning in 0.3s')).toMatchObject({
      passed: 2,
      total: 2,
    });
  });

  it('reads go test verbose lines and ignores subtests', () => {
    const out = [
      '=== RUN   TestA',
      '--- PASS: TestA (0.00s)',
      '--- FAIL: TestB (0.00s)',
      '    --- FAIL: TestB/sub (0.00s)',
      '--- SKIP: TestC (0.00s)',
      'FAIL',
      'FAIL\texample.com/x\t0.01s',
    ].join('\n');
    expect(parseTestOutput(out)).toEqual({
      format: 'go test',
      passed: 1,
      failed: 1,
      skipped: 1,
      total: 3,
    });
  });

  it('gives up on go test without verbose lines', () => {
    expect(parseTestOutput('ok  \texample.com/x\t0.01s')).toBeUndefined();
  });

  it('adds up every cargo test result line', () => {
    const out = [
      'test result: ok. 3 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out; finished in 0.00s',
      'test result: FAILED. 1 passed; 2 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s',
    ].join('\n');
    expect(parseTestOutput(out)).toEqual({
      format: 'cargo test',
      passed: 4,
      failed: 2,
      skipped: 1,
      total: 7,
    });
  });

  it('strips colour codes first', () => {
    const out = '\u001b[32m      Tests  \u001b[1m4 passed\u001b[22m (4)\u001b[39m';
    expect(parseTestOutput(out)).toMatchObject({ passed: 4, total: 4 });
  });

  it.each(['', 'hello world', 'Tests: lots of them'])(
    'returns nothing for "%s"',
    (text) => {
      expect(parseTestOutput(text)).toBeUndefined();
    },
  );

  it('stays quick on huge input and still finds a summary at the end', () => {
    const big = 'x '.repeat(1_000_000) + '\nTests  3 passed (3)';
    const started = Date.now();
    expect(parseTestOutput(big)).toMatchObject({ passed: 3 });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('is not slowed down by a huge line of digits', () => {
    const started = Date.now();
    const summary = '\n3 passed in 0.1s';
    expect(parseTestOutput('9'.repeat(200_000) + summary)).toMatchObject({ passed: 3 });
    expect(parseTestOutput('9'.repeat(200_000))).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('prefers the last summary over look-alike lines printed earlier', () => {
    const out = ['Tests  9 failed (9)', 'some logs', 'Tests  2 passed (2)'].join('\n');
    expect(parseTestOutput(out)).toMatchObject({ passed: 2, failed: 0 });
  });
});
