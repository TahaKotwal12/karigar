/**
 * A connector for one model, knowing what that model can do. Many providers say so
 * only in their model list, and without it "auto" tool mode would ask a model that
 * has native tools to write them out as text instead.
 */
import { insecureUrl, type ProviderProfile } from '../config';
import type { Logger } from '../logger';
import type { SecretsPort } from '../ports';
import type { ModelCaps } from '../types';
import { createProvider } from './factory';
import type { LLMProvider } from './types';

export interface ModelUse {
  model: string;
  /** The user's own settings for this model. They win over the list. */
  caps?: Partial<ModelCaps>;
}

/** The first message must not hang on a slow list. */
const LIMIT_MS = 5_000;
/** Several models are connected in a row: only the first one should wait. */
const RETRY_AFTER_MS = 60_000;

export function createConnector(
  secrets: SecretsPort,
  options: { limitMs?: number; logger?: Logger; now?: () => number } = {},
) {
  const { limitMs = LIMIT_MS, logger, now = Date.now } = options;
  const learned = new Map<string, Partial<ModelCaps>>();
  const failedAt = new Map<string, number>();

  /** What the list says, or undefined when it cannot be read just now. */
  async function ask(profile: ProviderProfile, provider: LLMProvider, model: string) {
    const where = JSON.stringify([profile.id, profile.adapter, profile.baseUrl]);
    const key = JSON.stringify([where, model]);
    const found = learned.get(key);
    if (found) return found;
    if (now() - (failedAt.get(where) ?? -Infinity) < RETRY_AFTER_MS) return undefined;
    try {
      const list = await provider.listModels?.(AbortSignal.timeout(limitMs));
      if (!list) return undefined;
      const caps = list.find((entry) => entry.id === model)?.caps ?? {};
      learned.set(key, caps);
      return caps;
    } catch {
      // Not knowing is no reason to stop: the careful way still works.
      logger?.warn('Could not read the model list; assuming no native tools.');
      failedAt.set(where, now());
      return undefined;
    }
  }

  return async function connect(
    profile: ProviderProfile,
    use: ModelUse,
  ): Promise<LLMProvider> {
    const make = (caps?: Partial<ModelCaps>) =>
      createProvider(profile, secrets, { caps, logger });
    const provider = await make(use.caps);
    // A preset that already says native needs no extra request. An address that is
    // not encrypted gets none either: the key would travel before any warning.
    const preset =
      use.caps?.nativeTools === undefined && provider.capabilities(use.model).nativeTools;
    if (preset || insecureUrl(profile.baseUrl)) return provider;
    const known = await ask(profile, provider, use.model);
    return known ? make({ ...known, ...use.caps }) : provider;
  };
}
