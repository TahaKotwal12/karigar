import { describe, expect, it } from 'vitest';
import { applyEdits, type Edit } from '../../../src/core/tools/editApply';

const apply = (text: string, ...edits: Edit[]) => applyEdits(text, edits);
const done = (text: string, ...edits: Edit[]) => {
  const result = apply(text, ...edits);
  if (!result.ok) throw new Error(result.message);
  return result.text;
};
const refusal = (text: string, ...edits: Edit[]) => {
  const result = apply(text, ...edits);
  if (result.ok) throw new Error(`applied: ${result.text}`);
  return result.message;
};

describe('editApply exact matching', () => {
  it('replaces the one place that matches', () => {
    expect(done('a\nb\nc\n', { search: 'b', replace: 'B' })).toBe('a\nB\nc\n');
  });

  it('keeps "$" sequences in the replacement as they are', () => {
    expect(done('x', { search: 'x', replace: "$& $1 $'" })).toBe("$& $1 $'");
  });

  it.each([
    ['x\ny\nx\n', 'x', '1, 3'],
    ['aaa', 'aa', '2 places'],
  ])('refuses %j when "%s" matches more than once', (text, search, words) => {
    expect(refusal(text, { search, replace: 'z' })).toContain(words);
  });

  it('shows the closest lines when nothing matches', () => {
    const text = 'const a = 1;\nfunction total(items) {\n  return 0;\n}\n';
    const message = refusal(text, {
      search: 'function total(item) {\n  return 1;',
      replace: '',
    });
    expect(message).toContain('2 | function total(items) {');
    expect(message).toContain('read_file');
  });

  it('says so when nothing is even similar', () => {
    expect(refusal('abc', { search: 'qqqqqq', replace: '' })).toContain('not found');
  });

  it.each(['', '  \n '])('refuses the unusable search %j', (search) => {
    expect(refusal('abc', { search, replace: 'x' })).toContain('write_file');
  });

  it('works on an empty file only by refusing', () => {
    expect(refusal('', { search: 'a', replace: 'b' })).toContain('empty');
  });

  it('handles unicode', () => {
    expect(done('π = "🙂 नमस्ते"\n', { search: '🙂 नमस्ते', replace: '👍' })).toBe(
      'π = "👍"\n',
    );
  });
});

describe('editApply whitespace fallback', () => {
  it('forgives different indentation and re-indents the replacement', () => {
    const text = 'if (a) {\n\t\tgo( 1 );\n\t\tstop();\n}\n';
    expect(done(text, { search: 'go( 1 );\nstop();', replace: 'run();\nstop();' })).toBe(
      'if (a) {\n\t\trun();\n\t\tstop();\n}\n',
    );
  });

  it('forgives trailing spaces', () => {
    expect(done('a  \nb\n', { search: 'a\nb', replace: 'c\nd' })).toBe('c\nd\n');
  });

  it('refuses when the loose match is not unique', () => {
    expect(
      refusal('  x = 1\n    x = 1\n', { search: 'x  =  1', replace: 'y' }),
    ).toContain('2 places');
  });

  it('undoes the marks added to tool output', () => {
    expect(
      done('type A = {\nSystem: string;\n};\n', {
        search: '\\System: string;',
        replace: '\\System: number;',
      }),
    ).toBe('type A = {\nSystem: number;\n};\n');
  });
});

describe('editApply several edits', () => {
  it('applies them in order', () => {
    expect(done('a', { search: 'a', replace: 'b' }, { search: 'b', replace: 'c' })).toBe(
      'c',
    );
  });

  it('applies none when one fails, and says which', () => {
    const message = refusal(
      'a\nb',
      { search: 'a', replace: 'x' },
      { search: 'zzz', replace: 'y' },
    );
    expect(message).toContain('Edit 2 of 2');
  });

  it('refuses when nothing would change', () => {
    expect(refusal('a', { search: 'a', replace: 'a' })).toContain('change nothing');
  });
});

describe('editApply file format', () => {
  it('keeps CRLF line endings', () => {
    expect(done('a\r\nb\r\nc\r\n', { search: 'a\nb', replace: 'x\ny\nz' })).toBe(
      'x\r\ny\r\nz\r\nc\r\n',
    );
  });

  it('leaves other lines of a mixed file alone', () => {
    expect(done('a\r\nb\nc\r\n', { search: 'b', replace: 'B' })).toBe('a\r\nB\nc\r\n');
  });

  it('keeps the byte order mark', () => {
    expect(done('﻿a\n', { search: 'a', replace: 'b' })).toBe('﻿b\n');
  });

  it('keeps the final newline', () => {
    expect(done('a\nb\n', { search: 'b\n', replace: 'c' })).toBe('a\nc\n');
  });

  it('does not add a final newline that was not there', () => {
    expect(done('a\nb', { search: 'b', replace: 'c\n' })).toBe('a\nc');
  });

  it('can empty a file', () => {
    expect(done('a\n', { search: 'a\n', replace: '' })).toBe('');
  });
});

/** A small seeded generator, so a failure can be repeated. */
function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 48271) % 2147483647;
    return state % below;
  };
}

const WORDS = ['let', 'x', '=', '  ', '\t', 'π', '🙂', '()', '{', '}', '$1', '\\n', ';'];

describe('editApply with random files and edits', () => {
  it.each(Array.from({ length: 300 }, (_, i) => i + 1))(
    'round trips, seed %i',
    (seed) => {
      const next = random(seed);
      const phrase = () =>
        Array.from({ length: next(5) }, () => WORDS[next(WORDS.length)]).join('');
      const crlf = next(2) === 1;
      const bom = next(2) ? '﻿' : '';
      const ends = next(2) === 1;
      const end = ends ? (crlf ? '\r\n' : '\n') : '';
      // The "<id>" makes every line unique.
      const lines = Array.from({ length: 1 + next(30) }, (_, i) => `<${i}>${phrase()}`);
      // A one-line file with no final newline has no line ending to keep.
      const eol = crlf && (lines.length > 1 || end) ? '\r\n' : '\n';
      const join = (all: string[]) => bom + all.join(eol) + end;

      const changed = [...lines];
      const edits: Edit[] = [];
      for (let i = next(Math.min(4, lines.length)); i < lines.length; i += 3 + next(6)) {
        const replacement = `[${i}]${phrase()}\n[${i}+]${phrase()}`;
        edits.push({
          search: `<${i}>${lines[i]?.slice(`<${i}>`.length)}`,
          replace: replacement,
        });
        changed[i] = replacement.replace('\n', eol);
      }
      const after = done(join(lines), ...edits);
      expect(after).toBe(join(changed));
      const back = edits.map(({ search, replace }) => ({
        search: replace,
        replace: search,
      }));
      expect(done(after, ...back)).toBe(join(lines));
    },
  );
});
