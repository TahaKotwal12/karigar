/** The change the Reviewer is shown, from the checkpoints. */
import type { Redact } from '../errors';

const MAX_DIFF = 100_000;

interface DiffShadow {
  snapshot(label: string): Promise<{ id?: string }>;
  diff(from: string, to: string): Promise<string>;
}

/**
 * What changed since `since`. Keys are blacked out BEFORE the cut, so a key split by
 * the cut cannot survive. Undefined when there is nothing to compare with.
 */
export async function diffSince(
  shadow: DiffShadow,
  hide: Redact,
  since: string | undefined,
): Promise<string | undefined> {
  if (!since) return undefined;
  const now = await shadow.snapshot('for review');
  if (!now.id) return undefined;
  return hide(await shadow.diff(since, now.id)).slice(0, MAX_DIFF);
}
