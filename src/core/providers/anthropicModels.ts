/** Reads one page of `GET /v1/models`. */
import * as z from 'zod';
import { StreamError } from '../errors';
import type { ModelCaps } from '../types';
import type { ModelInfo } from './types';

const optional = <T extends z.ZodType>(schema: T) => schema.nullish().catch(undefined);
const feature = optional(z.object({ supported: z.boolean() }));

const modelSchema = z.object({
  id: z.string(),
  max_input_tokens: optional(z.number()),
  max_tokens: optional(z.number()),
  capabilities: optional(z.object({ image_input: feature, thinking: feature })),
});

const pageSchema = z.object({
  data: z.array(z.unknown()),
  has_more: optional(z.boolean()),
  last_id: optional(z.string()),
});

function capsOf(model: z.infer<typeof modelSchema>): Partial<ModelCaps> {
  const caps = {
    contextWindow: model.max_input_tokens || undefined,
    maxOutput: model.max_tokens || undefined,
    vision: model.capabilities?.image_input?.supported,
    reasoning: model.capabilities?.thinking?.supported,
  };
  return Object.fromEntries(
    Object.entries(caps).filter(([, value]) => value !== undefined),
  );
}

/** `next` is the cursor for the following page, if there is one. */
export function parseModelPage(body: unknown): { models: ModelInfo[]; next?: string } {
  const page = pageSchema.safeParse(body);
  if (!page.success) throw new StreamError();
  const { data, has_more, last_id } = page.data;
  const models = data.flatMap((entry) => {
    const model = modelSchema.safeParse(entry);
    return model.success ? [{ id: model.data.id, caps: capsOf(model.data) }] : [];
  });
  return { models, next: has_more ? (last_id ?? undefined) : undefined };
}
