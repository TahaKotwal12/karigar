import { ConfigError } from '../errors';
import type { LLMProvider, ProviderConfig } from './types';

export type ProviderFactory = (config: ProviderConfig) => LLMProvider;

/** Maps an adapter name (such as "anthropic") to the code that builds it. */
export class ProviderRegistry {
  private readonly factories = new Map<string, ProviderFactory>();

  register(adapter: string, factory: ProviderFactory): void {
    if (this.factories.has(adapter)) {
      // A programming mistake: two adapters claim the same name.
      throw new ConfigError({ cause: new Error(`"${adapter}" registered twice`) });
    }
    this.factories.set(adapter, factory);
  }

  create(adapter: string, config: ProviderConfig): LLMProvider {
    const factory = this.factories.get(adapter);
    if (!factory) throw new ConfigError();
    return factory(config);
  }

  adapters(): string[] {
    return [...this.factories.keys()];
  }
}
