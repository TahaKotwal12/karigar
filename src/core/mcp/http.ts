/** A server reached at a web address ("Streamable HTTP"). */
import { AbortedError, McpError } from '../errors';
import { parseSSE } from '../providers/sse';
import { PROTOCOL, type McpTransport } from './client';
import { checkAddress } from './config';
import { isAnswer, parseLine, parseMessage, resultOf, type RpcMessage } from './rpc';

const TIMEOUT_MS = 120_000;
const MAX_CHARS = 8_000_000;

export interface HttpOptions {
  url: string;
  /** The whole Authorization header, or nothing. */
  authorization?: string;
  /** The saved key, blacked out if the server repeats it. */
  secret?: string;
  timeoutMs?: number;
}

/** Stops as soon as the answer is too long, so it cannot fill the memory. */
async function readText(response: Response): Promise<string> {
  const decoder = new TextDecoder();
  let text = '';
  for await (const chunk of response.body ?? []) {
    text += decoder.decode(chunk, { stream: true });
    if (text.length > MAX_CHARS) throw new McpError('reply');
  }
  return text + decoder.decode();
}

async function answerIn(response: Response, id: number): Promise<RpcMessage> {
  const type = response.headers.get('content-type') ?? '';
  if (type.includes('text/event-stream') && response.body) {
    for await (const event of parseSSE(response.body, MAX_CHARS)) {
      const message = parseLine(event.data);
      if (message && isAnswer(message, id)) return message;
    }
    throw new McpError('reply');
  }
  const text = await readText(response);
  const value: unknown = parseJson(text);
  const messages = (Array.isArray(value) ? value : [value]).map(parseMessage);
  const found = messages.find((m) => m && isAnswer(m, id));
  if (!found) throw new McpError('reply');
  return found;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new McpError('reply', { cause: error });
  }
}

export function httpTransport(options: HttpOptions): McpTransport {
  const url = checkAddress(options.url);
  let session: string | undefined;
  let greeted = false;
  let next = 0;
  let gone = false;

  async function post(body: object, signal?: AbortSignal): Promise<Response> {
    if (gone) throw new McpError('connect');
    const limit = AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        // A redirect could carry the key to another host.
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, limit]) : limit,
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...(options.authorization && { authorization: options.authorization }),
          ...(session && { 'mcp-session-id': session }),
          ...(greeted && { 'mcp-protocol-version': PROTOCOL }),
        },
        body: JSON.stringify(body),
      });
    } catch (error) {
      if (signal?.aborted) throw new AbortedError();
      throw new McpError('connect', { cause: error });
    }
    if (response.status === 401 || response.status === 403) {
      throw new McpError('auth');
    }
    // The server forgot us: a new chat has to say hello again.
    if (response.status === 404 && session) gone = true;
    if (!response.ok) {
      throw new McpError('connect', { detail: `status ${response.status}` });
    }
    session = response.headers.get('mcp-session-id') ?? session;
    return response;
  }

  return {
    async request(method, params, signal) {
      const id = ++next;
      const response = await post({ jsonrpc: '2.0', id, method, params }, signal);
      let message: RpcMessage;
      try {
        message = await answerIn(response, id);
      } catch (error) {
        if (signal?.aborted) throw new AbortedError();
        if (error instanceof McpError) throw error;
        throw new McpError('connect', { cause: error });
      }
      if (method === 'initialize') greeted = true;
      return resultOf(message, options.secret);
    },
    async notify(method) {
      const response = await post({ jsonrpc: '2.0', method });
      await response.body?.cancel().catch(() => {});
    },
    close() {
      gone = true;
    },
    alive: () => !gone,
  };
}
