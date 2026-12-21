/**
 * A pretend AI service for the integration tests: it speaks the OpenAI chat format on
 * 127.0.0.1 and answers from a script. So the whole road is real (settings, adapter,
 * streaming, tools), and only the model is made up.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export type Reply = { text: string } | { tool: string; input: unknown };

export const say = (text: string): Reply => ({ text });
export const use = (tool: string, input: unknown): Reply => ({ tool, input });

export interface FakeAi {
  url: string;
  /** Replaces the replies still to come. */
  script(replies: Reply[]): void;
  /** The body of each chat request, oldest first. */
  asked: string[];
  left(): number;
  close(): Promise<void>;
}

const body = (request: IncomingMessage) =>
  new Promise<string>((resolve) => {
    const parts: Buffer[] = [];
    request.on('data', (part: Buffer) => parts.push(part));
    request.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
  });

function stream(response: ServerResponse, reply: Reply, n: number): void {
  const delta =
    'text' in reply
      ? { content: reply.text }
      : {
          tool_calls: [
            {
              index: 0,
              id: `call-${n}`,
              type: 'function',
              function: { name: reply.tool, arguments: JSON.stringify(reply.input) },
            },
          ],
        };
  const end = 'text' in reply ? 'stop' : 'tool_calls';
  const chunks = [
    { choices: [{ index: 0, delta }] },
    { choices: [{ index: 0, delta: {}, finish_reason: end }] },
    { choices: [], usage: { prompt_tokens: 1200, completion_tokens: 30 } },
  ];
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const chunk of chunks) response.write(`data: ${JSON.stringify(chunk)}\n\n`);
  response.end('data: [DONE]\n\n');
}

/** A pretend plug-in (MCP) server with one tool. */
export async function startFakePlugin() {
  const calls: string[] = [];
  const server = createServer((request, response) => {
    void body(request).then((text) => {
      const { id, method } = JSON.parse(text) as { id?: number; method: string };
      if (id === undefined) return response.writeHead(202).end();
      if (method === 'tools/call') calls.push(text);
      const result =
        method === 'tools/list'
          ? { tools: [{ name: 'hello', inputSchema: { type: 'object' } }] }
          : { content: [{ type: 'text', text: 'Papaya from the plug-in' }] };
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    calls,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export async function startFakeAi(): Promise<FakeAi> {
  let replies: Reply[] = [];
  const asked: string[] = [];
  const server = createServer((request, response) => {
    void body(request).then((text) => {
      if (request.url === '/v1/models') {
        response.writeHead(200, { 'content-type': 'application/json' });
        return response.end(JSON.stringify({ data: [{ id: 'fake-model' }] }));
      }
      asked.push(text);
      const reply = replies.shift();
      if (reply) return stream(response, reply, asked.length);
      // A request nobody scripted fails loudly, in words the test log will show.
      response.writeHead(400, { 'content-type': 'application/json' });
      response.end('{"error":{"message":"the test script has no more replies"}}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    script: (next) => (replies = [...next]),
    asked,
    left: () => replies.length,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
