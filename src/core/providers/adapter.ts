/** What every provider adapter needs: safe URLs, secret lists, connection tests. */
import { KarigarError, ConfigError, NetworkError } from '../errors';
import type { TryOptions } from './retry';
import type { StreamEvent } from '../types';
import type { ChatRequest, ConnectionResult, ProviderConfig } from './types';

/** The URL is never attached to errors: it may hold a password or key. */
export function endpoint(config: ProviderConfig, path: string): URL {
  let url: URL;
  try {
    url = new URL(config.baseUrl);
  } catch {
    throw new ConfigError();
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) {
    throw new ConfigError();
  }
  url.pathname = url.pathname.replace(/\/+$/, '') + path;
  for (const [name, value] of Object.entries(config.queryParams ?? {})) {
    url.searchParams.set(name, value);
  }
  return url;
}

/** Every value that must never appear in an error. */
export function secretsOf(config: ProviderConfig, url: URL): string[] {
  return [
    config.apiKey ?? '',
    // Short values are ordinary words; hiding them would garble every message.
    ...Object.values(config.headers ?? {}).filter((value) => value.length >= 8),
    ...[...url.searchParams]
      .filter(([name]) => /key|token|secret|sig/i.test(name))
      .map(([, value]) => value),
  ];
}

type Send = (
  request: ChatRequest,
  signal: AbortSignal,
  how: TryOptions,
) => AsyncIterable<StreamEvent>;

/** A real chat proves the key (some model lists are public); else list models. */
export async function checkConnection(
  model: string | undefined,
  send: Send,
  listModels: (signal: AbortSignal) => Promise<unknown>,
  signal: AbortSignal,
): Promise<ConnectionResult> {
  try {
    if (!model) {
      await listModels(signal);
      return { ok: true };
    }
    const request: ChatRequest = {
      model,
      maxOutput: 16,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Say OK.' }] }],
    };
    for await (const event of send(request, signal, { maxTries: 1 })) void event;
    return { ok: true };
  } catch (cause) {
    const error = cause instanceof KarigarError ? cause : new NetworkError({ cause });
    return { ok: false, error };
  }
}
