// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ApprovalCard } from '../../webview/src/components/ApprovalCard';
import type { Item } from '../../webview/src/protocol';

afterEach(cleanup);

const card = (extra: Record<string, unknown> = {}) =>
  ({
    kind: 'approval',
    id: 'a1',
    what: 'write',
    risk: 'write',
    title: 'Change a file',
    path: 'src/a.ts',
    diff: '+x',
    sensitive: false,
    status: 'pending',
    ...extra,
  }) as Extract<Item, { kind: 'approval' }>;

const thing = (extra: Record<string, unknown> = {}) => ({
  name: 'settleTrade',
  kind: 'function',
  at: 'src/a.ts:5',
  answered: true,
  total: 7,
  files: 3,
  places: ['src/b.ts:3', 'src/c.ts:9'],
  ...extra,
});

const show = (item: ReturnType<typeof card>) =>
  render(<ApprovalCard item={item} onDecide={() => {}} onViewDiff={() => {}} />);

describe('ApprovalCard impact', () => {
  it('lists what the change touches, with a count and a few places', () => {
    show(card({ impact: { items: [thing()] } }));

    expect(screen.getByText('Used by other code')).toBeTruthy();
    expect(screen.getByText(/settleTrade/)).toBeTruthy();
    expect(screen.getByText(/7 uses in 3 files/)).toBeTruthy();
    expect(screen.getByText('src/b.ts:3')).toBeTruthy();
    expect(screen.getByText(/and 5 more/)).toBeTruthy();
  });

  it('ties each list of places to the thing it belongs to', () => {
    show(card({ impact: { items: [thing()] } }));
    expect(
      screen.getByRole('list', { name: 'Places that use settleTrade' }),
    ).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Used by other code' })).toBeTruthy();
  });

  it('says a count is a minimum when only part was checked', () => {
    show(card({ impact: { items: [thing({ total: 500, files: 200, partial: true })] } }));
    expect(screen.getByText(/at least 500 uses in at least 200 files/)).toBeTruthy();
  });

  it('is careful with "no other uses": the engine may not have read everything', () => {
    show(card({ impact: { items: [thing({ total: 0, files: 0, places: [] })] } }));
    expect(
      screen.getByText(/found no other uses \(it may not have read the whole project\)/),
    ).toBeTruthy();
  });

  it('never calls an unanswered check "no uses"', () => {
    show(
      card({
        impact: { items: [thing({ answered: false, total: 0, files: 0, places: [] })] },
      }),
    );
    expect(screen.getByText(/VS Code did not answer/)).toBeTruthy();
    expect(screen.queryByText(/no other uses/)).toBeNull();
  });

  it('shows the note when the engine was not asked or did not answer', () => {
    show(card({ impact: { items: [], note: 'VS Code did not answer in time.' } }));
    expect(screen.getByText('VS Code did not answer in time.')).toBeTruthy();
  });

  it('shows nothing extra without impact', () => {
    show(card());
    expect(screen.queryByText('Used by other code')).toBeNull();
  });
});
