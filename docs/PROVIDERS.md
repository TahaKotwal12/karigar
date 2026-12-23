# PROVIDERS spec

## Three adapters, many presets
| Adapter | Covers | Notes |
|---|---|---|
| openai-compatible | OpenAI, OpenRouter, Ollama, LM Studio, Groq, DeepSeek, Mistral, xAI, Together, Fireworks, Cerebras, vLLM, Azure OpenAI, any custom | `/chat/completions` with SSE streaming, tools, usage. Configurable base URL, headers, query params (Azure api-version), key optional (local) |
| anthropic | Anthropic Messages API | streaming events, tool_use blocks, system prompt, prompt caching hints (optional), thinking blocks passed through |
| gemini | Google Gemini API | generateContent streaming, functionDeclarations, usageMetadata |

Bedrock and Vertex need request signing or OAuth: planned for v0.2 behind the same interface.
Verify current API details from official docs while implementing each adapter; do not rely on memory. Record the doc URL and date in a code comment.

## Anthropic adapter notes (checked 2026-12-08)
- Sends `anthropic-version: 2026-10-21` and the key as `Authorization: Bearer` (`authStyle: 'x-api-key'` for gateways that need the old header).
- Never sends `temperature` (that version rejects it). `max_tokens` is the request's `maxOutput`, else the model's `maxOutput`.
- Options, both off by default: `promptCaching` (automatic caching) and `showThinking` (readable thinking summary; older models reject it).
- Thinking blocks come out as `reasoning_done` with the whole block in `providerData`; it must go back unchanged and in order.
- Every Claude model calls tools itself, so `nativeTools` defaults to true here.
- A refused reply ends with `done: other`; callers must not run its tool calls (one may already have been sent).
- Server-side refusal fallbacks (beta) are not enabled: they would answer with a model the user did not pick.

## Gemini adapter notes (checked 2026-12-08)
- `POST {base}/models/{model}:streamGenerateContent?alt=sse`, key in the `x-goog-api-key` header, never in the address.
- Tool schemas are cut down to Gemini's Schema subset (`geminiSchema.ts`); Karigar still validates tool inputs itself.
- `thoughtSignature` travels in `providerData`. On function calls and thoughts it goes back on the same part; one that arrived on answer text goes back as an empty part right after it.
- Limits, unverified against the live API: tool calls from another provider carry no signature, and newer models may reject that; free-form objects (no listed properties) may be refused.
- Schema cuts: fields named only inside a union beside `properties` are not sent; past 500 nodes the rest becomes text.
- A safety block (prompt or reply) throws `ContentBlockedError`; it is not retried.
- Google's guides now lead with the Interactions API; moving to it would be a new task.

## Settings and keys
- Settings live in `karigar.providers`, `karigar.models`, `karigar.roles`, `karigar.safety`, `karigar.budget`, all with `application` scope: a project's own settings file cannot change them.
- A key is stored under the provider id **and server address**; after changing the address, set the key again.
- Plain http to a host outside this computer or private network: the Settings page asks before testing it, and the chat warns that it is not encrypted before it sends.

## Preset shape
    { id, label, adapter, baseUrl, authStyle: 'bearer'|'api-key'|'x-api-key'|'x-goog-api-key'|'none', defaultModels[], docsUrl,
      keyUrl?, supportsModelList, notes, freeTier?: string, options? }

## Capabilities
`capabilities(model)` merges: preset defaults, model-list metadata when the API returns it (OpenRouter does), and user overrides in settings.
The list is read (`src/core/providers/connect.ts`) before a model is first used, unless the preset already says native, or the address is plain http to a computer outside your own network. It is read whatever the tool mode, because it also gives the context size and price; a tool mode you chose still wins, and so do your own values. It waits at most 5 seconds and remembers an answer until Karigar restarts. On failure Karigar carries on without it, and asks again at the next new chat or run (not within a minute). The request goes only to the configured provider, with the same key.
Unknown models get conservative defaults: contextWindow 32k, nativeTools false (-> xml strategy), maxOutput 4096. The UI lets the user raise them.

## Contract tests (test/contract) every adapter must pass against a mock HTTP server
1. Plain text streaming yields ordered text_delta events then done.
2. Tool call streamed in fragments is assembled into one tool_call with parsed JSON input.
3. Multiple tool calls in one turn.
4. Usage reported at end (or estimated when missing, flagged as estimated).
5. 401 -> AuthError; 429 -> RateLimitError with retry-after; 5xx -> retried with backoff; timeout -> TimeoutError.
6. Abort signal stops the stream quickly and cleanly.
7. Malformed JSON or truncated stream -> typed StreamError, no crash.
8. API key never appears in logs or error messages.

## Error classes (core/errors.ts)
AuthError, RateLimitError, ContextLengthError, TimeoutError, NetworkError, ProviderError(status, body redacted), ContentBlockedError, StreamError, AbortedError.
Each has a `userMessage` in plain words and a `retryable` flag.

## Retry policy
Exponential backoff with jitter, max 4 tries for retryable errors (8 tries and 3 minutes of waiting in all when a rate limit says when to come back), honour Retry-After but never wait less than the backoff step, no retry when the limit of the whole day is used up, tell the person about waits of 3 seconds or more, never retry after the first token streamed unless the caller opts in.

## Security
Keys live only in VS Code SecretStorage. Settings JSON stores only provider ids, base URLs and model names. Redact keys in every log. HTTPS required except localhost and private-network URLs
(warn on plain HTTP to other hosts).
