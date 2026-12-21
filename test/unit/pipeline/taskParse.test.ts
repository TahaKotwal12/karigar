import { describe, expect, it } from 'vitest';
import { parseTestsWritten, parseVerdict } from '../../../src/core/pipeline/taskParse';

describe('parseVerdict', () => {
  it('reads an approval', () => {
    expect(parseVerdict('VERDICT: APPROVE')).toEqual({ verdict: 'APPROVE', notes: '' });
  });

  it('reads a request for changes with the list that follows', () => {
    const text =
      'VERDICT: CHANGES_NEEDED\n1. HIGH: src/a.ts:3 bug. Fix it.\n2. LOW: name';
    expect(parseVerdict(text)).toEqual({
      verdict: 'CHANGES_NEEDED',
      notes: '1. HIGH: src/a.ts:3 bug. Fix it.\n2. LOW: name',
    });
  });

  it('allows blank lines first, spaces, Windows line ends and lower case', () => {
    expect(parseVerdict('\n\r\n  verdict:   approve  \r\nlooks fine')).toEqual({
      verdict: 'APPROVE',
      notes: 'looks fine',
    });
  });

  it.each([
    [''],
    ['   \n  '],
    ['Looks good to me. VERDICT: APPROVE'],
    ['Summary first\nVERDICT: APPROVE'],
    ['VERDICT: MAYBE'],
    ['VERDICT: APPROVE_ALL'],
    ['VERDICT:'],
  ])('is not an answer: %j', (text) => {
    expect(parseVerdict(text)).toBeUndefined();
  });
});

describe('parseTestsWritten', () => {
  it('reads the paths', () => {
    expect(
      parseTestsWritten(
        'TESTS_WRITTEN: a.test.ts, tests/b.test.ts\nEXPECTED_FAILURES: x',
      ),
    ).toEqual(['a.test.ts', 'tests/b.test.ts']);
  });

  it('finds the line anywhere in the summary', () => {
    expect(parseTestsWritten('Done.\n  TESTS_WRITTEN: a.test.ts\nRISKS\n- none')).toEqual(
      ['a.test.ts'],
    );
  });

  it.each([
    [''],
    ['I wrote tests'],
    ['TESTS_WRITTEN:'],
    ['TESTS_WRITTEN: none'],
    ['TESTS_WRITTEN: N/A, -'],
  ])('finds no tests in %j', (text) => {
    expect(parseTestsWritten(text)).toBeUndefined();
  });
});
