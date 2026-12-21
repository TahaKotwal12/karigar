import { beforeEach, describe, expect, it } from 'vitest';
import type { ApprovalRequest, CodeSymbol, Place } from '../../../src/core/ports';
import { changedLines } from '../../../src/core/tools/diff';
import { forgetSlowEngine } from '../../../src/core/tools/impact';
import type { WriteImpact } from '../../../src/core/types';
import { setup } from './setup';

const FILE = [
  'export function alpha() {', // 1
  '  return 1;', // 2
  '}', // 3
  '', // 4
  'export function settleTrade(x) {', // 5
  '  return x + 1;', // 6
  '}', // 7
  '',
].join('\n');

const symbol = (
  name: string,
  line: number,
  endLine: number,
  extra: Partial<CodeSymbol> = {},
): CodeSymbol => ({
  name,
  kind: 'function',
  path: '/ws/src/a.ts',
  line,
  column: 1,
  depth: 0,
  endLine,
  ...extra,
});

interface Fake {
  symbols?: CodeSymbol[] | null;
  /** `null`: the engine did not answer. */
  refs?: Record<string, Place[] | null>;
  broken?: boolean;
  unsaved?: boolean;
}

function make(fake: Fake, files: Record<string, string> = {}) {
  // Rejected, so the file stays as it was and the same change can be asked again.
  const no = { approved: false } as const;
  const made = setup({ 'src/a.ts': FILE, ...files }, [no, no, no]);
  const calls = { references: 0 };
  made.context.code = {
    symbols: async () => [],
    fileSymbols: async () => {
      if (fake.broken) throw new Error('engine crashed');
      if (fake.symbols === null) return undefined;
      return fake.symbols ?? [symbol('alpha', 1, 3), symbol('settleTrade', 5, 7)];
    },
    references: async (s) => {
      calls.references++;
      const found = fake.refs?.[s.name];
      return found === null ? undefined : (found ?? []);
    },
    files: async () => [],
    unsaved: () => fake.unsaved === true,
  };
  const impactOf = async (
    content: string,
    path = 'src/a.ts',
  ): Promise<WriteImpact | undefined> => {
    made.approval.requests.length = 0;
    await made.run('write_file', { path, content });
    const request = made.approval.requests[0] as Extract<
      ApprovalRequest,
      { kind: 'write' }
    >;
    return request.impact?.();
  };
  return { ...made, impactOf, calls };
}

const places = (...found: [string, number][]): Place[] =>
  found.map(([path, line]) => ({ path: `/ws/${path}`, line }));
const bodyChanged = FILE.replace('x + 1', 'x + 2');

beforeEach(() => forgetSlowEngine());

describe('tools/diff changedLines', () => {
  it('gives the old line numbers of changed and removed lines', () => {
    expect(changedLines('a\nb\nc\n', 'a\nB\nc\n')).toEqual({
      changed: [2],
      inserted: [],
    });
    expect(changedLines('a\nb\nc\n', 'a\nc\n')).toEqual({ changed: [2], inserted: [] });
  });

  it('gives the line above a pure insertion', () => {
    expect(changedLines('a\nc\n', 'a\nb\nc\n')).toEqual({ changed: [], inserted: [1] });
  });
});

describe('tools/impact on a write approval', () => {
  it('lists who uses the function that was changed, and only that one', async () => {
    const made = make({
      refs: {
        settleTrade: places(['src/a.ts', 5], ['src/b.ts', 3], ['src/c.ts', 9]),
        alpha: places(['src/z.ts', 1]),
      },
    });
    expect(await made.impactOf(bodyChanged)).toEqual({
      items: [
        {
          name: 'settleTrade',
          kind: 'function',
          at: 'src/a.ts:5',
          answered: true,
          total: 2,
          files: 2,
          places: ['src/b.ts:3', 'src/c.ts:9'],
        },
      ],
    });
  });

  it('names the innermost thing, not the class around it', async () => {
    const text = ['class Ledger {', '  settle() {', '    go();', '  }', '}', ''].join(
      '\n',
    );
    const made = make(
      {
        symbols: [
          symbol('Ledger', 1, 5, { kind: 'class' }),
          symbol('settle', 2, 4, { kind: 'method', depth: 1 }),
        ],
        refs: { settle: places(['src/b.ts', 1]), Ledger: places(['src/c.ts', 1]) },
      },
      { 'src/a.ts': text },
    );
    const found = await made.impactOf(text.replace('go()', 'stop()'));
    expect(found?.items.map((item) => item.name)).toEqual(['settle']);
  });

  it('does not blame a function for code added right after it', async () => {
    const made = make({ refs: { settleTrade: places(['src/b.ts', 1]) } });
    expect(await made.impactOf(`${FILE}export function beta() {}\n`)).toBeUndefined();
  });

  it('does blame the function that gets a new line inside it', async () => {
    const made = make({ refs: { settleTrade: places(['src/b.ts', 1]) } });
    const found = await made.impactOf(
      FILE.replace('  return x + 1;\n', '  const y = 1;\n  return x + 1;\n'),
    );
    expect(found?.items.map((item) => item.name)).toEqual(['settleTrade']);
  });

  it('leaves out its own lines and places Karigar may not read', async () => {
    const made = make(
      {
        refs: {
          settleTrade: [
            ...places(['src/a.ts', 6], ['src/b.ts', 3], ['.env', 1]),
            { path: '/other/x.ts', line: 1 },
          ],
        },
      },
      { '.env': 'x' },
    );
    const found = await made.impactOf(bodyChanged);
    expect(found?.items[0]).toMatchObject({ total: 1, places: ['src/b.ts:3'] });
  });

  it('counts one line used twice once', async () => {
    const made = make({
      refs: { settleTrade: places(['src/b.ts', 3], ['src/b.ts', 3], ['src/b.ts', 4]) },
    });
    const [item] = (await made.impactOf(bodyChanged))?.items ?? [];
    expect(item).toMatchObject({
      total: 2,
      files: 1,
      places: ['src/b.ts:3', 'src/b.ts:4'],
    });
  });

  it('shows five places at most, with the true count', async () => {
    const many = places(
      ...Array.from({ length: 8 }, (_, i): [string, number] => [`src/f${i}.ts`, 1]),
    );
    const made = make({ refs: { settleTrade: many } });
    const [item] = (await made.impactOf(bodyChanged))?.items ?? [];
    expect(item).toMatchObject({ total: 8, files: 8 });
    expect(item?.places).toHaveLength(5);
  });

  it('checks only the first few hundred places and says the count is a minimum', async () => {
    const many = places(
      ...Array.from({ length: 500 }, (_, i): [string, number] => [`src/f${i}.ts`, 1]),
    );
    const made = make({ refs: { settleTrade: many } });
    const [item] = (await made.impactOf(bodyChanged))?.items ?? [];
    expect(item).toMatchObject({ total: 500, partial: true });
  });

  it('says it did not hear back instead of "no uses" when the engine was silent', async () => {
    const made = make({ refs: { settleTrade: null } });
    const found = await made.impactOf(bodyChanged);
    expect(found?.note).toContain('did not answer');
    expect(found?.items[0]).toMatchObject({ answered: false, total: 0 });
  });

  it('says so when the outline of the file never came', async () => {
    const made = make({ symbols: null });
    const found = await made.impactOf(bodyChanged);
    expect(found).toMatchObject({ items: [] });
    expect(found?.note).toContain('did not answer');
  });

  it('does not wait again for an engine that was too slow a moment ago', async () => {
    const made = make({ refs: { settleTrade: null } });
    await made.impactOf(bodyChanged);
    const asked = made.calls.references;
    const again = await made.impactOf(bodyChanged);
    expect(made.calls.references).toBe(asked);
    expect(again?.note).toContain('too slow');
  });

  it('does not guess when the file has changes not saved in the editor', async () => {
    const made = make({ unsaved: true });
    const found = await made.impactOf(bodyChanged);
    expect(found?.items).toEqual([]);
    expect(found?.note).toContain('not saved');
  });

  it('says nothing when the change is in no named thing', async () => {
    const made = make({});
    expect(await made.impactOf(FILE.replace('\n\nexport', '\n// note\nexport'))).toBe(
      undefined,
    );
  });

  it('is not offered for a new file or without a code engine', async () => {
    const made = make({});
    await made.run('write_file', { path: 'src/new.ts', content: 'x\n' });
    const request = made.approval.requests[0] as Extract<
      ApprovalRequest,
      { kind: 'write' }
    >;
    expect(request.impact).toBeUndefined();

    const plain = setup({ 'src/a.ts': FILE }, [{ approved: true }]);
    await plain.run('write_file', { path: 'src/a.ts', content: bodyChanged });
    expect((plain.approval.requests[0] as { impact?: unknown }).impact).toBeUndefined();
  });

  it('never gets in the way of the approval when the engine fails', async () => {
    const made = make({ broken: true });
    expect(await made.impactOf(bodyChanged)).toBeUndefined();
  });
});
