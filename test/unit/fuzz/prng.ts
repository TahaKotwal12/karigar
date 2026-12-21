/** A tiny seeded random number maker (mulberry32). Same seed, same numbers, every run. */
export class Rng {
  private state: number;
  constructor(seed: number) {
    this.state = seed >>> 0;
  }
  /** A number from 0 up to (not including) 1. */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(max: number): number {
    return Math.floor(this.next() * max);
  }
  pick<T>(items: readonly T[]): T {
    return items[this.int(items.length)] as T;
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  /** Between `min` and `max` pieces picked from `items`, joined together. */
  mix(items: readonly string[], min: number, max: number, glue = ''): string {
    const count = min + this.int(max - min + 1);
    return Array.from({ length: count }, () => this.pick(items)).join(glue);
  }
}

export const SEED = 20240607;

/** Runs `body` a fixed number of times, so every machine sees the same inputs. */
export function fuzz(
  seed: number,
  iterations: number,
  body: (rng: Rng, i: number) => void,
): number {
  const rng = new Rng(seed);
  for (let i = 0; i < iterations; i++) body(rng, i);
  return iterations;
}
