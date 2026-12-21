import * as z from 'zod';
import { StreamError } from '../../src/core/errors';
import { streamSSE } from '../../src/core/providers/http';
import { retryStream } from '../../src/core/providers/retry';
import type {
  ChatRequest,
  LLMProvider,
  ProviderConfig,
} from '../../src/core/providers/types';
import type { StreamEvent } from '../../src/core/types';

// A made-up wire format, only used to prove that the contract harness works.
const wire = z.discriminatedUnion('t', [
  z.object({ t: z.literal('text'), v: z.string() }),
  z.object({
    t: z.literal('tool'),
    index: z.number(),
    name: z.string().optional(),
    args: z.string(),
  }),
  z.object({ t: z.literal('usage'), in: z.number(), out: z.number() }),
]);

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new StreamError();
  }
}

async function* attempt(
  config: ProviderConfig,
  request: ChatRequest,
  signal: AbortSignal,
): AsyncGenerator<StreamEvent> {
  const calls = new Map<number, { name: string; args: string }>();
  let sawUsage = false;
  let finished = false;
  const events = streamSSE({
    url: `${config.baseUrl}/chat`,
    headers: { authorization: `Bearer ${config.apiKey}` },
    body: JSON.stringify(request),
    secrets: [config.apiKey ?? ''],
    signal,
    timeoutMs: config.timeoutMs,
    logger: config.logger,
  });

  for await (const { data } of events) {
    if (data === '[DONE]') {
      finished = true;
      break;
    }
    const parsed = wire.safeParse(parseJson(data));
    if (!parsed.success) throw new StreamError();
    const item = parsed.data;
    if (item.t === 'text') yield { type: 'text_delta', text: item.v };
    if (item.t === 'usage') {
      sawUsage = true;
      yield { type: 'usage', in: item.in, out: item.out };
    }
    if (item.t === 'tool') {
      const call = calls.get(item.index) ?? { name: '', args: '' };
      call.name ||= item.name ?? '';
      call.args += item.args;
      calls.set(item.index, call);
    }
  }
  if (!finished) throw new StreamError();
  for (const [index, { name, args }] of calls) {
    yield { type: 'tool_call', id: `call_${index}`, name, input: parseJson(args) };
  }
  if (!sawUsage) yield { type: 'usage', in: 1, out: 1, estimated: true };
  yield { type: 'done', stopReason: calls.size > 0 ? 'tool_use' : 'end' };
}

export function createMockAdapter(config: ProviderConfig): LLMProvider {
  return {
    id: config.id,
    capabilities: () => ({
      contextWindow: 32_000,
      maxOutput: 4096,
      nativeTools: true,
      vision: false,
      reasoning: false,
    }),
    stream: (request, signal) =>
      retryStream(() => attempt(config, request, signal), { ...config.retry, signal }),
    testConnection: async () => ({ ok: true }),
  };
}
