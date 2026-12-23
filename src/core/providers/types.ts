import type { KarigarError } from '../errors';
import type { Logger } from '../logger';
import type { Message, ModelCaps, StreamEvent } from '../types';
import type { TryOptions, RetryOptions } from './retry';

/** A tool as sent to a model: the input schema is plain JSON Schema. */
export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ChatRequest {
  model: string;
  system?: string;
  messages: Message[];
  tools?: ToolDefinition[];
  temperature?: number;
  maxOutput?: number;
}

export interface ProviderConfig {
  id: string;
  baseUrl: string;
  /** Comes from SecretsPort. Local servers need none. */
  apiKey?: string;
  headers?: Record<string, string>;
  queryParams?: Record<string, string>;
  /** Longest silence allowed while waiting for the provider. */
  timeoutMs?: number;
  retry?: RetryOptions;
  logger?: Logger;
}

export interface ModelInfo {
  id: string;
  caps?: Partial<ModelCaps>;
}

export type ConnectionResult = { ok: true } | { ok: false; error: KarigarError };

export interface LLMProvider {
  readonly id: string;
  capabilities(model: string): ModelCaps;
  /**
   * Run tool calls only if `done` says `tool_use` or `max_tokens`: a reply that
   * was refused or broke off may already have sent one.
   * Yields at most one `usage` event holding the totals, then one `done` event.
   * Every failure is thrown as a KarigarError
   * (AbortedError when `signal` aborts).
   */
  stream(
    request: ChatRequest,
    signal: AbortSignal,
    /** `onRetry` hears about each wait before a new try. */
    how?: TryOptions,
  ): AsyncIterable<StreamEvent>;
  listModels?(signal?: AbortSignal): Promise<ModelInfo[]>;
  testConnection(signal?: AbortSignal): Promise<ConnectionResult>;
}
