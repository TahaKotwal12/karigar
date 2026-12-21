/** Works out what a model can do from several sources. */
import type { ModelCaps } from '../types';

/** Used for anything nobody has told us about. */
export const CONSERVATIVE_CAPS: ModelCaps = {
  contextWindow: 32_000,
  maxOutput: 4096,
  nativeTools: false,
  vision: false,
  reasoning: false,
};

/**
 * Later layers win: preset defaults, then what the model list says, then the
 * user's own overrides. An empty value never erases a known one.
 */
export function resolveCaps(...layers: (Partial<ModelCaps> | undefined)[]): ModelCaps {
  const known = layers.flatMap((layer) =>
    Object.entries(layer ?? {}).filter(([, value]) => value !== undefined),
  );
  return { ...CONSERVATIVE_CAPS, ...Object.fromEntries(known) };
}
