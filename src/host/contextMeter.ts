/** How much of the model's context window (its short-term memory) the last reply filled. */
import { CONSERVATIVE_CAPS } from '../core/toolcalls/capabilities';
import type { Usage } from '../core/types';

export function contextOf(usage: Pick<Usage, 'in' | 'out'>, limit: number | undefined) {
  const used = usage.in + usage.out;
  if (!limit) return { used };
  // The fallback size is what Karigar plans with when nobody said: not a fact.
  const assumed = limit === CONSERVATIVE_CAPS.contextWindow;
  return { used, limit, ...(assumed && { assumed }) };
}
