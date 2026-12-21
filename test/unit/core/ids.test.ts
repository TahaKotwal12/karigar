import { describe, expect, it } from 'vitest';
import { createIdGenerator, newId } from '../../../src/core/ids';

const zeros = () => new Uint8Array(16);

describe('ids', () => {
  it('makes 26 character ids when called', () => {
    expect(newId()).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('stays unique and sorted when many are made at once', () => {
    const ids = Array.from({ length: 5000 }, () => newId());

    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(ids);
  });

  it('sorts by time when the clock moves forward', () => {
    let time = 1000;
    const next = createIdGenerator({ now: () => time });
    const first = next();
    time = 2000;

    expect(next() > first).toBe(true);
  });

  it('stays sorted when the clock goes backwards', () => {
    let time = 5000;
    const next = createIdGenerator({ now: () => time });
    const first = next();
    time = 1000;

    expect(next() > first).toBe(true);
  });

  it('moves to the next millisecond when the random part overflows', () => {
    const next = createIdGenerator({
      now: () => 1,
      random: () => new Uint8Array(16).fill(31),
    });
    const first = next();
    const second = next();

    expect(second > first).toBe(true);
    expect(second).toHaveLength(26);
  });

  it('encodes the time in the first ten characters', () => {
    const next = createIdGenerator({ now: () => 33, random: zeros });

    expect(next()).toBe('0000000011' + '0'.repeat(16));
  });
});
