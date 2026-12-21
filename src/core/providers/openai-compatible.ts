/**
 * OpenAI-style Chat Completions. Wire format checked on 2026-12-08:
 * - https://developers.openai.com/api/reference/resources/chat
 * - https://developers.openai.com/api/reference/resources/chat/subresources/completions/streaming-events
 * - https://openrouter.ai/docs/api_reference/streaming.md
 * - https://openrouter.ai/docs/api_reference/errors-and-debugging.md
 * - https://openrouter.ai/docs/api/api-reference/models/list-all-models-and-their-properties.md
 * - https://docs.ollama.com/api/openai-compatibility
 * - https://api-docs.deepseek.com/guides/thinking_mode
 */
import type { ModelCaps, StreamEvent } from '../types';
import { checkConnection, endpoint, secretsOf } from './adapter';
import { resolveCaps } from '../toolcalls/capabilities';
import { redactor, requestJson, streamSSE } from './http';
import { parseModelList } from './openaiModels';
import { buildChatBody, type RequestOptions } from './openaiRequest';
import { ReplyAssembler } from './openaiResponse';
import { retryStream } from './retry';
import type { ChatRequest, LLMProvider, ModelInfo, ProviderConfig } from './types';

export interface OpenAIOptions extends RequestOptions {
  /** How the key is sent. Azure uses an `api-key` header. */
  authStyle?: 'bearer' | 'api-key' | 'none';
  /** Preset defaults, then model-list data, then the user's overrides. */
  defaultCaps?: Partial<ModelCaps>;
  capOverrides?: Partial<ModelCaps>;
  /** Model used to test the connection. Without it only the model list is read. */
  testModel?: string;
}

export type OpenAIConfig = ProviderConfig & OpenAIOptions;

/** Headers for a request, plus every value that must never appear in an error. */
function credentials(config: OpenAIConfig, url: URL) {
  const { apiKey, authStyle, headers: extra = {} } = config;
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...(apiKey &&
      (authStyle === 'api-key'
        ? { 'api-key': apiKey }
        : { authorization: `Bearer ${apiKey}` })),
    ...extra,
  };
  return { headers, secrets: secretsOf(config, url) };
}

export function createOpenAICompatibleProvider(config: OpenAIConfig): LLMProvider {
  const listed = new Map<string, Partial<ModelCaps>>();
  const { timeoutMs, logger } = config;

  async function* attempt(request: ChatRequest, signal: AbortSignal) {
    const url = endpoint(config, '/chat/completions');
    const { headers, secrets } = credentials(config, url);
    const body = JSON.stringify(buildChatBody(request, config));
    const reply = new ReplyAssembler(redactor(secrets));
    const events = streamSSE({
      url: url.toString(),
      headers,
      body,
      secrets,
      signal,
      timeoutMs,
      logger,
    });
    for await (const event of events) yield* reply.add(event);
    yield* reply.finish(body.length);
  }

  const stream = (
    request: ChatRequest,
    signal: AbortSignal,
    maxTries?: number,
  ): AsyncIterable<StreamEvent> =>
    retryStream(() => attempt(request, signal), {
      ...config.retry,
      ...(maxTries && { maxTries }),
      signal,
    });

  async function listModels(signal = new AbortController().signal): Promise<ModelInfo[]> {
    const url = endpoint(config, '/models');
    const { headers, secrets } = credentials(config, url);
    const body = await requestJson({
      url: url.toString(),
      headers,
      secrets,
      signal,
      timeoutMs,
      logger,
    });
    const models = parseModelList(body);
    for (const model of models) listed.set(model.id, model.caps ?? {});
    return models;
  }

  return {
    id: config.id,
    capabilities: (model) =>
      resolveCaps(config.defaultCaps, listed.get(model), config.capOverrides),
    stream,
    listModels,
    testConnection: (signal = new AbortController().signal) =>
      checkConnection(config.testModel, stream, listModels, signal),
  };
}
