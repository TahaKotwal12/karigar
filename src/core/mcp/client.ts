/**
 * The part of the Model Context Protocol Karigar uses: say hello, list the tools,
 * call one. How the messages travel (web address or program) is the transport's job.
 */
import * as z from 'zod';
import { McpError } from '../errors';

export interface McpTransport {
  request(method: string, params: object, signal?: AbortSignal): Promise<unknown>;
  notify(method: string): Promise<void>;
  close(): void;
  /** False once it can no longer be used. */
  alive?(): boolean;
}

export const PROTOCOL = '2025-06-18';
const MAX_PAGES = 10;

const toolSchema = z.object({
  name: z.string().min(1).max(128),
  description: z.string().optional(),
  inputSchema: z.record(z.string(), z.unknown()).optional(),
});
export type McpToolInfo = z.infer<typeof toolSchema>;

const listSchema = z.object({
  tools: z.array(z.unknown()),
  nextCursor: z.string().optional(),
});

const contentSchema = z.object({
  type: z.string(),
  text: z.string().optional(),
  data: z.string().optional(),
  mimeType: z.string().optional(),
  uri: z.string().optional(),
  resource: z
    .object({ uri: z.string().optional(), text: z.string().optional() })
    .optional(),
});

const resultSchema = z.object({
  content: z.array(z.unknown()).default([]),
  structuredContent: z.unknown().optional(),
  isError: z.boolean().optional(),
});

export interface McpResult {
  text: string;
  /** base64 */
  pictures: string[];
  isError: boolean;
}

function read<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new McpError('reply');
  return parsed.data;
}

export async function hello(transport: McpTransport, signal?: AbortSignal) {
  await transport.request(
    'initialize',
    {
      protocolVersion: PROTOCOL,
      capabilities: {},
      clientInfo: { name: 'karigar', version: '0.1.0' },
    },
    signal,
  );
  await transport.notify('notifications/initialized');
}

export async function listTools(
  transport: McpTransport,
  signal?: AbortSignal,
): Promise<McpToolInfo[]> {
  const tools: McpToolInfo[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const params = cursor ? { cursor } : {};
    const reply = read(listSchema, await transport.request('tools/list', params, signal));
    for (const item of reply.tools) {
      // One badly described tool must not hide the others.
      const tool = toolSchema.safeParse(item);
      if (tool.success) tools.push(tool.data);
    }
    cursor = reply.nextCursor;
    if (!cursor) break;
  }
  return tools;
}

export async function callTool(
  transport: McpTransport,
  name: string,
  input: unknown,
  signal?: AbortSignal,
): Promise<McpResult> {
  const params = { name, arguments: input };
  const reply = read(resultSchema, await transport.request('tools/call', params, signal));
  const texts: string[] = [];
  const pictures: string[] = [];
  for (const item of reply.content) {
    const part = contentSchema.safeParse(item).data;
    if (!part) continue;
    if (part.type === 'image' && part.data) pictures.push(part.data);
    else if (part.text !== undefined) texts.push(part.text);
    else if (part.resource?.text !== undefined) texts.push(part.resource.text);
    else texts.push(`[${part.type}${part.uri ? `: ${part.uri}` : ''} not shown]`);
  }
  if (!texts.length && reply.structuredContent !== undefined) {
    texts.push(JSON.stringify(reply.structuredContent));
  }
  return { text: texts.join('\n'), pictures, isError: reply.isError === true };
}
