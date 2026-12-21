import { describe, expect, it } from 'vitest';
import { isSensitiveWrite } from '../../../src/core/safety/writeGuard';

describe('writeGuard: files that weaken protection', () => {
  it.each([
    '.karigarignore',
    '.gitignore',
    'sub/.gitignore',
    'KARIGAR.md',
    'AGENTS.md',
    'CLAUDE.md',
    '.karigarrules',
  ])('always shows a change to %s to a person', (path) => {
    expect(isSensitiveWrite(path)).toBe(true);
  });

  it('does not treat an ordinary document that way', () => {
    expect(isSensitiveWrite('docs/guide.md')).toBe(false);
  });
});
