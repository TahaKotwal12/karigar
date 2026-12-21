import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface MockResponse {
  status?: number;
  headers?: Record<string, string>;
  /** Written one by one, so a chunk boundary can fall anywhere. */
  chunks?: string[];
  /** 'no-response' never answers; 'stall' sends the chunks and then goes quiet. */
  hang?: 'no-response' | 'stall';
  /** Sends the body in pieces of this many bytes, a moment apart. */
  splitBytes?: number;
  /** Drops the connection after the chunks. */
  cut?: boolean;
}

export interface MockServer {
  url: string;
  requests: { headers: IncomingHttpHeaders; body: string; url: string }[];
  /** Replies still connected to a client. */
  openResponses(): number;
  /** One response per request; the last one repeats. */
  reply(...responses: MockResponse[]): void;
  close(): Promise<void>;
}

function pieces({ chunks = [], splitBytes }: MockResponse): (string | Buffer)[] {
  if (!splitBytes) return chunks;
  const all = Buffer.from(chunks.join(''));
  const count = Math.ceil(all.length / splitBytes);
  return Array.from({ length: count }, (_, i) =>
    all.subarray(i * splitBytes, (i + 1) * splitBytes),
  );
}

export async function startMockServer(): Promise<MockServer> {
  let queue: MockResponse[] = [];
  const requests: MockServer['requests'] = [];

  let open = 0;

  const server = createServer((request, response) => {
    let body = '';
    open++;
    response.on('close', () => open--);
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', async () => {
      requests.push({ headers: request.headers, body, url: request.url ?? '' });
      const next = (queue.length > 1 ? queue.shift() : queue[0]) ?? { status: 404 };
      if (next.hang === 'no-response') return;
      response.writeHead(next.status ?? 200, {
        'content-type': 'text/event-stream',
        ...next.headers,
      });
      response.flushHeaders();
      for (const piece of pieces(next)) {
        response.write(piece);
        if (next.splitBytes) await new Promise((resolve) => setTimeout(resolve, 1));
      }
      if (next.hang === 'stall') return;
      if (next.cut) setTimeout(() => response.destroy(), 5);
      else response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    openResponses: () => open,
    reply: (...responses) => {
      queue = responses;
      requests.length = 0;
    },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
