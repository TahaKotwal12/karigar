/**
 * Google Gemini generateContent API. Checked on 2026-12-08 (the ai.google.dev
 * pages redirect to aistudio.google.com):
 * - https://ai.google.dev/api/generate-content
 * - https://aistudio.google.com/api-reference/generate-content/stream-generate-content
 * - https://ai.google.dev/api/caching (Content, Part and Schema)
 * - https://ai.google.dev/api/models
 * - https://ai.google.dev/gemini-api/docs/thought-signatures
 * - https://ai.google.dev/gemini-api/docs/troubleshooting
 * - https://ai.google.dev/gemini-api/docs/api-key
 * The guides now lead with a newer "Interactions" API; generateContent is still
 * listed and not marked deprecated.
 */
import type { ModelCaps, StreamEvent } from '../types';
import { checkConnection, endpoint, secretsOf } from './adapter';
import { resolveCaps } from '../toolcalls/capabilities';
import { parseModelPage } from './geminiModels';
import { buildGenerateBody, type GeminiRequestOptions } from './geminiRequest';
import { CandidateAssembler, geminiHttpError } from './geminiResponse';
import { redactor, requestJson, streamSSE } from './http';
import { retryStream } from './retry';
import type { ChatRequest, LLMProvider, ModelInfo, ProviderConfig } from './types';

/** A server that always says "there is more" must not loop forever. */
const MAX_MODEL_PAGES = 20;

export interface GeminiOptions extends GeminiRequestOptions {
  authStyle?: 'x-goog-api-key' | 'none';
  defaultCaps?: Partial<ModelCaps>;
  capOverrides?: Partial<ModelCaps>;
  /** Model used to test the connection. Without it only the model list is read. */
  testModel?: string;
}

export type GeminiConfig = ProviderConfig & GeminiOptions;

export function createGeminiProvider(config: GeminiConfig): LLMProvider {
  const listed = new Map<string, Partial<ModelCaps>>();
  const { timeoutMs, logger } = config;

  /** Everything a request needs except its body. The key never goes in the URL. */
  function target(path: string, query: Record<string, string> = {}) {
    const url = endpoint(config, path);
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    const { apiKey, authStyle } = config;
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      ...(apiKey && authStyle !== 'none' && { 'x-goog-api-key': apiKey }),
      ...config.headers,
    };
    const secrets = secretsOf(config, url);
    const mapError = geminiHttpError;
    return { url: url.toString(), headers, secrets, timeoutMs, logger, mapError };
  }

  async function* attempt(request: ChatRequest, signal: AbortSignal) {
    // Encoded so a typed model name cannot change the path.
    const model = encodeURIComponent(request.model.replace(/^models\//, ''));
    const options = target(`/models/${model}:streamGenerateContent`, { alt: 'sse' });
    const body = JSON.stringify(buildGenerateBody(request, config));
    const reply = new CandidateAssembler(redactor(options.secrets));
    for await (const event of streamSSE({ ...options, body, signal })) {
      yield* reply.add(event);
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
    let token: string | undefined;
    for (let page = 0; page < MAX_MODEL_PAGES; page++) {
      const query = { pageSize: '1000', ...(token && { pageToken: token }) };
      const reply = parseModelPage(
        await requestJson({ ...target('/models', query), signal }),
      );
      models.push(...reply.models);
      token = reply.next;
      if (!token) break;
    }
    for (const model of models) listed.set(model.id, model.caps ?? {});
    return models;
  }

  return {
    id: config.id,
    capabilities: (model) =>
      resolveCaps(
        // Gemini models call functions themselves.
        { nativeTools: true },
        config.defaultCaps,
        listed.get(model.replace(/^models\//, '')),
        config.capOverrides,
      ),
    stream,
    listModels,
    testConnection: (signal = new AbortController().signal) =>
      checkConnection(config.testModel, stream, listModels, signal),
  };
}
