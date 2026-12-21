/** The plug-in servers the user added. They come from the user's own settings only. */
import * as z from 'zod';
import { McpError } from '../errors';

export const SERVER_NAME = /^[a-z0-9][a-z0-9-]{0,23}$/;

const serverSchema = z
  .object({
    name: z.string().regex(SERVER_NAME),
    /** An online server, or one listening on this computer. */
    url: z.string().max(500).optional(),
    /** Or a program to run, which talks over its input and output. */
    command: z.string().min(1).max(500).optional(),
    args: z.array(z.string().max(500)).max(40).default([]),
    /** For a program: the variable that receives the saved key. */
    keyEnv: z
      .string()
      .regex(/^[A-Za-z_][A-Za-z0-9_]{0,60}$/)
      .optional(),
    /** For an address: how the saved key goes into the Authorization header. */
    auth: z.enum(['bearer', 'raw']).default('bearer'),
    enabled: z.boolean().default(true),
  })
  .refine((s) => (s.url === undefined) !== (s.command === undefined), {
    message: 'Give either "url" or "command".',
  });

export type McpServer = z.infer<typeof serverSchema>;

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Keys and project text must not travel unprotected over a network. */
export function checkAddress(address: string): URL {
  let url: URL;
  try {
    url = new URL(address);
  } catch (error) {
    throw new McpError('address', { cause: error });
  }
  const safe =
    url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL.has(url.hostname));
  if (!safe || url.username || url.password) throw new McpError('address');
  return url;
}

export const secretName = (server: string) => `karigar.mcp.${server}`;

export function readServers(value: unknown): { servers: McpServer[]; bad: number } {
  const list = Array.isArray(value) ? value : [];
  const servers: McpServer[] = [];
  let bad = 0;
  const names = new Set<string>();
  for (const item of list) {
    const parsed = serverSchema.safeParse(item);
    if (!parsed.success || names.has(parsed.data.name)) {
      bad++;
      continue;
    }
    names.add(parsed.data.name);
    servers.push(parsed.data);
  }
  return { servers, bad };
}
