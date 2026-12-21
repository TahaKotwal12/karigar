import { describe, expect, it } from 'vitest';
import { dropSeen } from '../../../src/host/replay';

describe('dropSeen', () => {
  it('drops the live events the stored ones already end with', () => {
    expect(
      dropSeen([{ n: 1 }, { n: 2 }, { n: 3 }], [{ n: 2 }, { n: 3 }, { n: 4 }]),
    ).toEqual([{ n: 4 }]);
  });
  it('keeps everything when nothing overlaps', () => {
    expect(dropSeen([{ n: 1 }], [{ n: 2 }, { n: 3 }])).toEqual([{ n: 2 }, { n: 3 }]);
  });
  it('drops all when all were already stored, and handles empty lists', () => {
    expect(dropSeen([{ n: 1 }, { n: 2 }], [{ n: 1 }, { n: 2 }])).toEqual([]);
    expect(dropSeen([], [{ n: 1 }])).toEqual([{ n: 1 }]);
    expect(dropSeen([{ n: 1 }], [])).toEqual([]);
  });
});
