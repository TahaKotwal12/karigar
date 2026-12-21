import { useRef, useState } from 'react';
import type { Done } from './useSettings';

/**
 * Tells one form whether its own last save worked. An answer to a different
 * form or an older save is ignored, and any edit hides the old "Saved".
 */
export function useAnswer(done: Done | undefined) {
  const sent = useRef(new Set<number>());
  const [, redraw] = useState(0);
  const mine = done && sent.current.has(done.n) ? done : undefined;
  return {
    remember(n: number): number {
      sent.current.add(n);
      return n;
    },
    /** Call when the user changes a field. */
    edited(): void {
      if (sent.current.size) {
        sent.current.clear();
        redraw((n) => n + 1);
      }
    },
    saved: mine?.ok === true,
    error:
      mine && !mine.ok
        ? (mine.message ?? 'That could not be saved. Try again.')
        : undefined,
  };
}
