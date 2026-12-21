import * as z from 'zod';
import { StreamError } from '../errors';
import type { ModelCaps } from '../types';
import type { ModelInfo } from './types';

const optional = <T extends z.ZodType>(schema: T) => schema.nullish().catch(undefined);

// Only OpenRouter documents most of these; other servers usually send just `id`.
const modelSchema = z.object({
  id: z.string(),
  context_length: optional(z.number()),
  supported_parameters: optional(z.array(z.string())),
  top_provider: optional(z.object({ max_completion_tokens: optional(z.number()) })),
  architecture: optional(z.object({ input_modalities: optional(z.array(z.string())) })),
  pricing: optional(
    z.object({ prompt: optional(z.string()), completion: optional(z.string()) }),
  ),
});

const listSchema = z.union([
  z.array(z.unknown()),
  z.object({ data: z.array(z.unknown()) }).transform((body) => body.data),
]);

/** Price per token as text to price per million; negative means "it varies". */
function perMillion(price: string | null | undefined): number | undefined {
  const value = Number(price || NaN);
  return value >= 0 ? Number((value * 1_000_000).toFixed(6)) : undefined;
}

function capsOf(model: z.infer<typeof modelSchema>): Partial<ModelCaps> {
  const parameters = model.supported_parameters;
  // A zero or negative size would leave no room for any message.
  const size = (value: number | null | undefined) =>
    value && value > 0 ? value : undefined;
  const caps = {
    contextWindow: size(model.context_length),
    maxOutput: size(model.top_provider?.max_completion_tokens),
    nativeTools: parameters?.includes('tools'),
    reasoning: parameters?.includes('reasoning'),
    vision: model.architecture?.input_modalities?.includes('image'),
    inputPricePerM: perMillion(model.pricing?.prompt),
    outputPricePerM: perMillion(model.pricing?.completion),
  };
  return Object.fromEntries(
    Object.entries(caps).filter(([, value]) => value !== undefined),
  );
}

/** Reads a `/models` reply. Entries without an id are skipped. */
export function parseModelList(body: unknown): ModelInfo[] {
  const list = listSchema.safeParse(body);
  if (!list.success) throw new StreamError();
  return list.data.flatMap((entry) => {
    const model = modelSchema.safeParse(entry);
    return model.success ? [{ id: model.data.id, caps: capsOf(model.data) }] : [];
  });
}
