import { afterEach, describe, expect, it, vi } from 'vitest';
import { AbortedError } from '../../../src/core/errors';
import { callTool, hello, listTools } from '../../../src/core/mcp/client';
import { httpTransport } from '../../../src/core/mcp/http';

interface Seen {
  body: { id?: number; method: string; params?: { cursor?: string } };
  headers: Record<string, string>;
  redirect?: string;
}

/** Stands in for a server: no test talks to the network. */
function server(answer: (seen: Seen) => Response) {
  const requests: Seen[] = [];
  vi.stubGlobal('fetch', async (_url: URL, init: RequestInit) => {
    const seen: Seen = {
      body: JSON.parse(String(init.body)) as Seen['body'],
      headers: init.headers as Record<string, string>,
      redirect: init.redirect,
    };
    requests.push(seen);
    return answer(seen);
  });
  return requests;
}

const json = (id: number | undefined, result: unknown, headers = {}) =>
  new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), {
    headers: { 'content-type': 'application/json', ...headers },
  });

const url = 'https://example.com/mcp';

afterEach(() => vi.unstubAllGlobals());

describe('mcp/http', () => {
  it('says hello, keeps the session and sends the key when talking to a server', async () => {
    const requests = server(({ body }) => {
      if (body.id === undefined) return new Response(null, { status: 202 });
      return json(body.id, { tools: [{ name: 'a' }] }, { 'mcp-session-id': 's1' });
    });
    const transport = httpTransport({ url, authorization: 'Bearer k' });
    await hello(transport);
    expect((await listTools(transport)).map((t) => t.name)).toEqual(['a']);
    expect(requests.map((r) => r.body.method)).toEqual([
      'initialize',
      'notifications/initialized',
      'tools/list',
    ]);
    expect(requests[0]!.headers['mcp-session-id']).toBeUndefined();
    expect(requests[2]!.headers['mcp-session-id']).toBe('s1');
    expect(requests[2]!.headers['mcp-protocol-version']).toBe('2025-06-18');
    expect(requests[2]!.headers.authorization).toBe('Bearer k');
    expect(requests[2]!.redirect).toBe('error');
  });

  it('reads the answer when it comes as a stream of events', async () => {
    server(({ body }) => {
      const events = [
        { jsonrpc: '2.0', method: 'notifications/progress' },
        {
          jsonrpc: '2.0',
          id: body.id,
          result: { content: [{ type: 'text', text: 'hi' }] },
        },
      ];
      const text = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
      return new Response(text, { headers: { 'content-type': 'text/event-stream' } });
    });
    const result = await callTool(httpTransport({ url }), 'x', {});
    expect(result).toEqual({ text: 'hi', pictures: [], isError: false });
  });

  it('follows the next page when the list is long', async () => {
    server(({ body }) =>
      body.params?.cursor
        ? json(body.id, { tools: [{ name: 'b' }, { wrong: true }] })
        : json(body.id, { tools: [{ name: 'a' }], nextCursor: '2' }),
    );
    const tools = await listTools(httpTransport({ url }));
    expect(tools.map((t) => t.name)).toEqual(['a', 'b']);
  });

  it.each([
    [401, 'auth'],
    [403, 'auth'],
    [500, 'connect'],
  ])('reports status %s as a %s problem', async (status, code) => {
    server(() => new Response('no', { status }));
    await expect(hello(httpTransport({ url }))).rejects.toMatchObject({ code });
  });

  it('reports the complaint when the server answers with an error', async () => {
    server(
      ({ body }) =>
        new Response(
          JSON.stringify({ id: body.id, error: { code: -1, message: 'no such tool' } }),
        ),
    );
    await expect(callTool(httpTransport({ url }), 'x', {})).rejects.toMatchObject({
      code: 'reply',
      userMessage: expect.stringContaining('no such tool') as string,
    });
  });

  it.each(['<html>', '{}', '[]'])('rejects %s when it is not an answer', async (text) => {
    server(() => new Response(text));
    await expect(hello(httpTransport({ url }))).rejects.toMatchObject({ code: 'reply' });
  });

  it('reports a connection problem when the server cannot be reached', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('refused')));
    await expect(hello(httpTransport({ url }))).rejects.toMatchObject({
      code: 'connect',
    });
  });

  it('stops when the task is stopped', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('aborted')));
    const stop = AbortSignal.abort();
    await expect(hello(httpTransport({ url }), stop)).rejects.toThrow(AbortedError);
  });

  it('refuses to send anything once it is closed', async () => {
    const requests = server(({ body }) => json(body.id, {}));
    const transport = httpTransport({ url });
    transport.close();
    await expect(callTool(transport, 'x', {})).rejects.toMatchObject({ code: 'connect' });
    expect(requests).toEqual([]);
  });

  it('says it is gone when the server forgot the session', async () => {
    let calls = 0;
    server(({ body }) =>
      calls++ === 0
        ? json(body.id, {}, { 'mcp-session-id': 's1' })
        : new Response('gone', { status: 404 }),
    );
    const transport = httpTransport({ url });
    await transport.request('initialize', {});
    expect(transport.alive?.()).toBe(true);
    await expect(listTools(transport)).rejects.toMatchObject({ code: 'connect' });
    expect(transport.alive?.()).toBe(false);
  });

  it('blacks out the saved key when the server repeats it', async () => {
    server(({ body }) =>
      body.method === 'tools/list'
        ? new Response(
            JSON.stringify({ id: body.id, error: { message: 'bad plain-key-123' } }),
          )
        : json(body.id, { content: [{ type: 'text', text: 'you sent plain-key-123' }] }),
    );
    const transport = httpTransport({ url, secret: 'plain-key-123' });
    expect((await callTool(transport, 'x', {})).text).toBe('you sent [your saved key]');
    await expect(listTools(transport)).rejects.toMatchObject({
      userMessage: expect.not.stringContaining('plain-key') as string,
    });
  });

  it('stops reading an answer that is far too long', async () => {
    server(() => new Response('x'.repeat(8_100_000)));
    await expect(hello(httpTransport({ url }))).rejects.toMatchObject({ code: 'reply' });
  });
});
