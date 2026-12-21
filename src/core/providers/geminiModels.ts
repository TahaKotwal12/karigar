/** Reads one page of `GET /models`. */
import * as z from 'zod';
import { StreamError } from '../errors';
import type { ModelCaps } from '../types';
import type { ModelInfo } from './types';

const optional = <T extends z.ZodType>(schema: T) => schema.nullish().catch(undefined);

const modelSchema = z.object({
  name: z.string(),
  inputTokenLimit: optional(z.number()),
  outputTokenLimit: optional(z.number()),
  thinking: optional(z.boolean()),
  supportedGenerationMethods: optional(z.array(z.string())),
});

const pageSchema = z.object({
  models: z.array(z.unknown()).default([]),
  nextPageToken: optional(z.string()),
});

function capsOf(model: z.infer<typeof modelSchema>): Partial<ModelCaps> {
  const caps = {
    contextWindow: model.inputTokenLimit || undefined,
    maxOutput: model.outputTokenLimit || undefined,
    reasoning: model.thinking ?? undefined,
  };
  return Object.fromEntries(
    Object.entries(caps).filter(([, value]) => value !== undefined),
  );
}

/** Keeps chat models only. `next` is the token for the following page. */
export function parseModelPage(body: unknown): { models: ModelInfo[]; next?: string } {
  const page = pageSchema.safeParse(body);
  if (!page.success) throw new StreamError();
  const models = page.data.models.flatMap((entry) => {
    const model = modelSchema.safeParse(entry);
    if (!model.success) return [];
    const methods = model.data.supportedGenerationMethods;
    if (methods && !methods.includes('generateContent')) return [];
    const id = model.data.name.replace(/^models\//, '');
    return [{ id, caps: capsOf(model.data) }];
  });
  return { models, next: page.data.nextPageToken || undefined };
}
