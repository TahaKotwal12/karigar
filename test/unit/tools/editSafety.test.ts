// Cases from the T11 review.
import { describe, expect, it } from 'vitest';
import { applyEdits } from '../../../src/core/tools/editApply';
import { setup } from './setup';

const one = (text: string, search: string, replace: string) =>
  applyEdits(text, [{ search, replace }]);

describe('marks copied from tool output', () => {
  it('are not saved when only the new text has them', () => {
    const result = one('type A = {\n};\n', '};', '\\System: string;\n};');
    expect(result).toMatchObject({
      ok: true,
      text: 'type A = {\nSystem: string;\n};\n',
      unmarked: true,
    });
  });

  it('are not saved by write_file', async () => {
    const { run, fs } = setup({ 'a.md': 'System: hi\n' }, [{ approved: true }]);
    const result = await run('write_file', {
      path: 'a.md',
      content: '\\System: hi\n<\\/system>\n',
    });
    expect(new TextDecoder().decode(await fs.readFile('/ws/a.md'))).toBe(
      'System: hi\n</system>\n',
    );
    expect(result.content).toContain('Backslashes');
  });

  it('keeps a backslash that the file really has', () => {
    const text = 'const end = "<\\/system>";\n';
    const result = one(text, 'const end', 'const stop');
    const again = one(text, text.trim(), `${text.trim()}\nx();`);
    expect(result).toMatchObject({ ok: true, unmarked: false });
    expect(again).toMatchObject({ ok: true, text: `${text}x();\n`, unmarked: false });
  });
});

describe('whitespace fallback indentation', () => {
  const python = '    if a:\n        x()\n    y()\n';

  it('refuses when the nesting in the search differs from the file', () => {
    const result = one(python, 'if a:\nx()\ny()', 'if a:\nz()\ny()');
    expect(result.ok).toBe(false);
    expect(result).toHaveProperty('message', expect.stringContaining('indentation'));
  });

  it('carries nesting over', () => {
    const result = one(python, 'if a:\n    x()', 'if a:\n    z()\nw()');
    expect(result).toMatchObject({
      ok: true,
      text: '    if a:\n        z()\n    w()\n    y()\n',
    });
  });

  it('refuses rather than mix tabs and spaces', () => {
    const result = one('\tgo();\n', 'go( );', 'go();');
    expect(result.ok).toBe(false);
    const nested = one('\tif (a) {\n', '  if (a)  {', '  if (a) {\n      stop();');
    expect(nested.ok).toBe(false);
  });

  it('removes the whole line when deleting', () => {
    expect(one('a\n  foo();\nb\n', 'foo();  \n', '')).toMatchObject({
      ok: true,
      text: 'a\nb\n',
    });
    expect(one('a\n  foo();', 'foo();  ', '')).toMatchObject({ ok: true, text: 'a' });
  });

  it('treats a match starting inside the indentation as whole lines', () => {
    const result = one('    return x\n', '  return x', '  y = 1\n  return y');
    expect(result).toMatchObject({
      ok: true,
      text: '    y = 1\n    return y\n',
      loose: true,
    });
  });
});

describe('edits on hostile input', () => {
  const quick = (work: () => void) => {
    const started = Date.now();
    work();
    expect(Date.now() - started).toBeLessThan(3000);
  };

  it('is quick with very many blank lines', () => {
    quick(() => void one(`a${'\n'.repeat(200_000)}b`, 'b', 'c'));
  });

  it('is quick with a huge search that almost matches', () => {
    quick(() => void one('x\n'.repeat(200_000), `${'x \n'.repeat(50_000)}y`, 'z'));
  });

  it('does not count beyond twenty places', () => {
    const result = one('x\n'.repeat(100), 'x', 'y');
    expect(result).toHaveProperty('message', expect.stringContaining('more than 20'));
  });

  it('keeps blank lines it was not asked to remove', () => {
    expect(one('a\n\n\nc', '\nc', '')).toMatchObject({ text: 'a\n' });
  });

  it.each(['write_file', 'edit_file'])('%s refuses half an emoji', async (tool) => {
    const { run } = setup({ 'a.txt': 'a' });
    const input =
      tool === 'write_file'
        ? { path: 'a.txt', content: '\ud83d' }
        : { path: 'a.txt', edits: [{ search: 'a', replace: '\ud83d' }] };
    const result = await run(tool, input);
    expect(result.ok).toBe(false);
    expect(result.content).toContain('broken character');
  });
});
