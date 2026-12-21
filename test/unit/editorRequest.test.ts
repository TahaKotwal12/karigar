import { describe, expect, it } from 'vitest';
import { askAbout, fixThis } from '../../src/core/editorRequest';

const code = {
  path: 'src/a.ts',
  startLine: 3,
  endLine: 4,
  language: 'typescript',
  text: 'const a = b;\nreturn a;',
};

describe('editorRequest', () => {
  it('names the file and lines and quotes the code when asking about it', () => {
    expect(askAbout(code)).toBe(
      'About `src/a.ts`, lines 3-4:\n\n```typescript\nconst a = b;\nreturn a;\n```\n\n',
    );
  });

  it('says one line when there is only one', () => {
    expect(askAbout({ ...code, endLine: 3 })).toContain('line 3:');
  });

  it('uses a longer fence when the code has one of its own', () => {
    const text = 'x\n````\ny';
    expect(askAbout({ ...code, text })).toContain('`````typescript\n');
  });

  it('cuts very long code and says so', () => {
    const out = askAbout({ ...code, text: 'x'.repeat(30_000) });
    expect(out.length).toBeLessThan(21_000);
    expect(out).toContain('cut short');
  });

  it('lists what VS Code reports when fixing', () => {
    const out = fixThis(code, [
      { line: 3, severity: 'error', message: 'b is\nnot defined', source: 'ts' },
    ]);
    expect(out).toMatch(/^Fix the problem in `src\/a\.ts`, lines 3-4\./);
    expect(out).toContain('- line 3, error: b is not defined (ts)');
    expect(out).toContain('const a = b;');
  });

  it('asks to find what is wrong when VS Code reports nothing', () => {
    expect(fixThis(code, [])).toMatch(/^Find and fix what is wrong in/);
  });
});
