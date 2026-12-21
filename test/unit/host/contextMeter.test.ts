import { describe, expect, it } from 'vitest';
import { contextOf } from '../../../src/host/contextMeter';

describe('contextMeter', () => {
  it('counts what was sent and received as filling the window', () => {
    expect(contextOf({ in: 900, out: 100 }, 64_000)).toEqual({
      used: 1000,
      limit: 64_000,
    });
  });

  it('leaves the limit out when the model size is unknown', () => {
    expect(contextOf({ in: 5, out: 5 }, undefined)).toEqual({ used: 10 });
  });
});
