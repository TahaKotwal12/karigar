/** Builds the right connector for a saved provider profile. */
import { secretKeyFor, type ProviderProfile } from '../config';
import type { Logger } from '../logger';
import type { SecretsPort } from '../ports';
import type { ModelCaps } from '../types';
import { createAnthropicProvider } from './anthropic';
import { createGeminiProvider } from './gemini';
import { createOpenAICompatibleProvider } from './openai-compatible';
import { PRESETS } from './presets';
import { ProviderRegistry } from './registry';
import type { LLMProvider } from './types';

const registry = new ProviderRegistry();
registry.register('openai-compatible', createOpenAICompatibleProvider);
registry.register('anthropic', createAnthropicProvider);
registry.register('gemini', createGeminiProvider);

export interface CreateProviderOptions {
  /** The user's overrides for the model in use. */
  caps?: Partial<ModelCaps>;
  logger?: Logger;
}

export async function createProvider(
  profile: ProviderProfile,
  secrets: SecretsPort,
  options: CreateProviderOptions = {},
): Promise<LLMProvider> {
  const known = PRESETS.find((p) => p.id === profile.presetId);
  // A preset's switches only make sense for its own kind of connector.
  const preset = known?.adapter === profile.adapter ? known : undefined;
  const apiKey =
    preset?.authStyle === 'none' ? undefined : await secrets.get(secretKeyFor(profile));
  const config = {
    ...preset?.options,
    ...(preset && { authStyle: preset.authStyle }),
    id: profile.id,
    baseUrl: profile.baseUrl,
    apiKey,
    capOverrides: options.caps,
    logger: options.logger,
    testModel: profile.defaultModel || undefined,
    showThinking: profile.showThinking,
    promptCaching: profile.promptCaching,
  };
  return registry.create(profile.adapter, config);
}
