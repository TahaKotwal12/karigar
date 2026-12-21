/** JSON-RPC, the message shape both transports share. */
import * as z from 'zod';
import { McpError } from '../errors';

const replySchema = z.object({
  id: z.union([z.string(), z.number()]).nullish(),
  method: z.string().optional(),
  result: z.unknown().optional(),
  error: z.object({ code: z.number().optional(), message: z.string() }).optional(),
});

export type RpcMessage = z.infer<typeof replySchema>;

export const parseMessage = (value: unknown): RpcMessage | undefined =>
  replySchema.safeParse(value).data;

export const parseLine = (text: string): RpcMessage | undefined => {
  try {
    return parseMessage(JSON.parse(text));
  } catch {
    return undefined;
  }
};

/** A server that repeats the key must not pass it on to the model or a saved chat. */
export function hideKey(text: string, key: string | undefined): string {
  return key && key.length >= 6 ? text.replaceAll(key, '[your saved key]') : text;
}

/** The answer's result, or the server's own complaint. */
export function resultOf(message: RpcMessage, key?: string): unknown {
  if (message.error) {
    const detail = hideKey(message.error.message, key);
    throw new McpError('reply', { detail });
  }
  if (!key || message.result === undefined) return message.result;
  // The key as it looks inside JSON text.
  const inJson = JSON.stringify(key).slice(1, -1);
  return JSON.parse(hideKey(JSON.stringify(message.result), inJson)) as unknown;
}

export const isAnswer = (message: RpcMessage, id: number) =>
  message.id === id && message.method === undefined;
