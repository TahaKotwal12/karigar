/**
 * Anthropic Messages API. Wire format checked on 2026-12-08:
 * - https://platform.claude.com/docs/en/api/overview
 * - https://platform.claude.com/docs/en/api/messages
 * - https://platform.claude.com/docs/en/api/models/list
 * - https://platform.claude.com/docs/en/api/errors
 * - https://platform.claude.com/docs/en/api/migration-2026-10-21
 * - https://platform.claude.com/docs/en/build-with-claude/streaming
 * - https://platform.claude.com/docs/en/build-with-claude/extended-thinking
 * - https://platform.claude.com/docs/en/build-with-claude/prompt-caching
 * - https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls
 */
import type { ModelCaps, StreamEvent } from '../types';
import { checkConnection, endpoint, secretsOf } from './adapter';
import { resolveCaps } from '../toolcalls/capabilities';
import { parseModelPage } from './anthropicModels';
import { buildMessagesBody, type AnthropicRequestOptions } from './anthropicRequest';
import { MessageAssembler } from './anthropicResponse';
import { redactor, requestJson, streamSSE } from './http';
import { retryStream } from './retry';
import type { ChatRequest, LLMProvider, ModelInfo, ProviderConfig } from './types';

const API_VERSION = '2026-10-21';
/** A server that always says "there is more" must not loop forever. */
const MAX_MODEL_PAGES = 20;

export interface AnthropicOptions extends AnthropicRequestOptions {
  /** `x-api-key` is the older header; some gateways only read that one. */
  authStyle?: 'bearer' | 'x-api-key' | 'none';
  defaultCaps?: Partial<ModelCaps>;
  capOverrides?: Partial<ModelCaps>;
  /** Model used to test the connection. Without it only the model list is read. */
  testModel?: string;
}

export type AnthropicConfig = ProviderConfig & AnthropicOptions;

export function createAnthropicProvider(config: AnthropicConfig): LLMProvider {
  const listed = new Map<string, Partial<ModelCaps>>();
  const { timeoutMs, logger } = config;

  /** Everything a request needs except its body. */
  function target(path: string, query: Record<string, string> = {}) {
    // People often paste the address with /v1 on the end.
    const baseUrl = config.baseUrl.replace(/\/v1\/*$/, '');
    const url = endpoint({ ...config, baseUrl }, `/v1${path}`);
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    const { apiKey, authStyle } = config;
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'anthropic-version': API_VERSION,
      ...(apiKey &&
        authStyle !== 'none' &&
        (authStyle === 'x-api-key'
          ? { 'x-api-key': apiKey }
          : { authorization: `Bearer ${apiKey}` })),
      ...config.headers,
    };
    const secrets = secretsOf(config, url);
    return { url: url.toString(), headers, secrets, timeoutMs, logger };
  }

  const capabilities = (model: string): ModelCaps =>
    resolveCaps(
      // Every Claude model can call tools itself.
      { nativeTools: true },
      config.defaultCaps,
      listed.get(model),
      config.capOverrides,
    );

  async function* attempt(request: ChatRequest, signal: AbortSignal) {
    const options = target('/messages');
    const maxTokens = request.maxOutput ?? capabilities(request.model).maxOutput;
    const body = JSON.stringify(buildMessagesBody(request, maxTokens, config));
    const reply = new MessageAssembler(redactor(options.secrets));
    for await (const event of streamSSE({ ...options, body, signal })) {
      yield* reply.add(event);
      if (reply.stopped) break;
    }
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
    const models: ModelInfo[] = [];
    let after: string | undefined;
    for (let page = 0; page < MAX_MODEL_PAGES; page++) {
      const query = { limit: '1000', ...(after && { after_id: after }) };
      const reply = parseModelPage(
        await requestJson({ ...target('/models', query), signal }),
      );
      models.push(...reply.models);
      after = reply.next;
      if (!after) break;
    }
    for (const model of models) listed.set(model.id, model.caps ?? {});
    return models;
  }

  return {
    id: config.id,
    capabilities,
    stream,
    listModels,
    testConnection: (signal = new AbortController().signal) =>
      checkConnection(config.testModel, stream, listModels, signal),
  };
}
