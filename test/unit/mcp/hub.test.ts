import { afterEach, describe, expect, it, vi } from 'vitest';
import { McpError } from '../../../src/core/errors';
import type { McpTransport } from '../../../src/core/mcp/client';
import type { McpServer } from '../../../src/core/mcp/config';
import { createMcpHub } from '../../../src/host/mcpHub';
import { InMemorySecrets } from '../../fakes/inMemorySecrets';

afterEach(() => vi.unstubAllGlobals());

function setup(list: unknown, options: { trusted?: boolean; toolCount?: number } = {}) {
  const opened: { server: McpServer; key?: string }[] = [];
  const closed: string[] = [];
  const dead = new Set<string>();
  const secrets = new InMemorySecrets();
  const value = { list };
  const hub = createMcpHub({
    settings: { get: () => value.list, update: async () => {} },
    secrets,
    storage: '/store',
    trusted: () => options.trusted ?? true,
    open(server, key): McpTransport {
      opened.push({ server, key });
      return {
        async request(method) {
          if (server.name === 'broken') throw new McpError('connect');
          if (method !== 'tools/list') return {};
          const length = options.toolCount ?? 1;
          return { tools: Array.from({ length }, (_, i) => ({ name: `t${i}` })) };
        },
        async notify() {},
        close: () => void closed.push(server.name),
        alive: () => !dead.has(server.name),
      };
    },
  });
  return { hub, opened, closed, dead, secrets, value };
}

const one = { name: 'one', url: 'https://one.test/mcp' };

describe('mcp/hub', () => {
  it('gives the tools of every server that is on, with its saved key', async () => {
    const off = { name: 'off', command: 'npx', enabled: false };
    const { hub, secrets, opened } = setup([one, off]);
    await secrets.store('karigar.mcp.one', 'k1');
    const { tools, warnings } = await hub.tools();
    expect(tools.map((t) => t.name)).toEqual(['mcp__one__t0']);
    expect(warnings).toEqual([]);
    expect(opened.map((o) => [o.server.name, o.key])).toEqual([['one', 'k1']]);
  });

  it('starts nothing when the folder is not trusted', async () => {
    const { hub, opened } = setup([one], { trusted: false });
    expect(await hub.tools()).toEqual({ tools: [], warnings: [] });
    expect(opened).toEqual([]);
  });

  it('keeps the other servers when one fails, and tries it again next time', async () => {
    const { hub, opened, closed } = setup([
      one,
      { name: 'broken', command: 'npx' },
      { name: 'BAD' },
    ]);
    const first = await hub.tools();
    expect(first.tools).toHaveLength(1);
    const said = first.warnings.join(' ');
    expect(said).toContain('broken');
    expect(said).toContain('did not answer');
    expect(said).toContain('mcpServers');
    expect(closed).toEqual(['broken']);
    await hub.tools();
    expect(opened.filter((o) => o.server.name === 'one')).toHaveLength(1);
    expect(opened.filter((o) => o.server.name === 'broken')).toHaveLength(2);
  });

  it('connects again when the settings, the key or the server changed', async () => {
    const { hub, opened, closed, dead, secrets, value } = setup([one]);
    await hub.tools();
    await secrets.store('karigar.mcp.one', 'new');
    await hub.tools();
    dead.add('one');
    await hub.tools();
    dead.clear();
    value.list = [{ ...one, url: 'https://two.test/mcp' }];
    await hub.tools();
    expect(opened).toHaveLength(4);
    expect(closed).toHaveLength(3);
  });

  it('closes a server that was removed, and all of them at the end', async () => {
    const { hub, closed, value } = setup([one, { name: 'two', command: 'npx' }]);
    await hub.tools();
    value.list = [one];
    await hub.tools();
    expect(closed).toEqual(['two']);
    hub.dispose();
    expect(closed).toEqual(['two', 'one']);
  });

  it('stops at sixty tools and says so', async () => {
    const { hub } = setup([one], { toolCount: 70 });
    const { tools, warnings } = await hub.tools();
    expect(tools).toHaveLength(60);
    expect(warnings.join(' ')).toContain('60');
  });

  it('sends the key the way the server wants it', async () => {
    const sent: (string | undefined)[] = [];
    vi.stubGlobal('fetch', async (_url: URL, init: RequestInit) => {
      sent.push((init.headers as Record<string, string>).authorization);
      return new Response('no', { status: 401 });
    });
    const secrets = new InMemorySecrets();
    await secrets.store('karigar.mcp.one', 'k');
    await secrets.store('karigar.mcp.two', 'k');
    const list = [one, { name: 'two', url: 'https://two.test', auth: 'raw' }];
    const hub = createMcpHub({
      settings: { get: () => list, update: async () => {} },
      secrets,
      storage: '/store',
    });
    const { warnings } = await hub.tools();
    expect(sent.sort()).toEqual(['Bearer k', 'k']);
    expect(warnings).toHaveLength(2);
  });

  it('tests a server on the side, without cutting off the chats using it', async () => {
    const { hub, opened, closed } = setup([one]);
    await hub.tools();
    expect(await hub.check(opened[0]!.server)).toEqual(['mcp__one__t0']);
    expect(closed).toEqual(['one']);
    await hub.tools();
    expect(opened).toHaveLength(2);
  });

  it('cuts a server off at once when it is forgotten', async () => {
    const { hub, closed } = setup([one]);
    await hub.tools();
    hub.forget('one');
    expect(closed).toEqual(['one']);
  });
});
