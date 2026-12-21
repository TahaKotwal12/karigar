/**
 * Events that came live while the stored ones were being read may also be in what was
 * read. Drops from the start of `held` the part that the stored tail already has.
 */
export function dropSeen<T>(stored: readonly T[], held: readonly T[]): T[] {
  const key = (event: T) => JSON.stringify(event);
  const tail = stored.map(key);
  const next = held.map(key);
  for (let k = Math.min(tail.length, next.length); k > 0; k--) {
    const overlap = tail.slice(-k).every((value, i) => value === next[i]);
    if (overlap) return held.slice(k);
  }
  return [...held];
}
