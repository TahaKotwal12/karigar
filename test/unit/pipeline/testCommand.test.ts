import { describe, expect, it } from 'vitest';
import {
  MAX_TEST_COMMAND,
  readTestCommand,
} from '../../../src/core/pipeline/testCommand';

const settings = (value: unknown) => ({
  get: (key: string) => (key === 'testCommand' ? value : undefined),
  update: async () => undefined,
});

describe('readTestCommand', () => {
  it.each([[undefined], [null], [''], ['   ']])('finds nothing for %j', (value) => {
    expect(readTestCommand(settings(value))).toEqual({});
  });

  it('trims a good command', () => {
    expect(readTestCommand(settings('  npm test  '))).toEqual({ command: 'npm test' });
  });

  it.each([[5], [true], [{}], [['npm test']]])('ignores %j with a reason', (value) => {
    const result = readTestCommand(settings(value));
    expect(result.command).toBeUndefined();
    expect(result.problem).toContain('not text');
  });

  it('ignores a command with a line break', () => {
    const result = readTestCommand(settings('npm test\nrm -rf x'));
    expect(result.command).toBeUndefined();
    expect(result.problem).toContain('one line');
  });

  it('ignores a very long command', () => {
    const result = readTestCommand(settings('x'.repeat(MAX_TEST_COMMAND + 1)));
    expect(result.command).toBeUndefined();
    expect(result.problem).toContain('longer');
  });
});
