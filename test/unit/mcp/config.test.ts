import { describe, expect, it } from 'vitest';
import { McpError } from '../../../src/core/errors';
import { checkAddress, readServers } from '../../../src/core/mcp/config';

describe('mcp/config', () => {
  it('accepts an address server and a program server when they are well formed', () => {
    const { servers, bad } = readServers([
      { name: 'docs', url: 'https://example.com/mcp' },
      { name: 'browser', command: 'npx', args: ['-y', 'x'] },
    ]);
    expect(bad).toBe(0);
    expect(servers.map((s) => [s.name, s.auth, s.enabled])).toEqual([
      ['docs', 'bearer', true],
      ['browser', 'bearer', true],
    ]);
  });

  it('counts an entry as bad when it has both, neither, a bad name or a repeat', () => {
    const { servers, bad } = readServers([
      { name: 'a', url: 'https://x.test', command: 'npx' },
      { name: 'b' },
      { name: 'Has Space', command: 'npx' },
      { name: 'c', command: 'npx' },
      { name: 'c', command: 'node' },
      'text',
    ]);
    expect(servers.map((s) => s.name)).toEqual(['c']);
    expect(bad).toBe(5);
  });

  it('gives an empty list when the setting is not a list', () => {
    expect(readServers(undefined)).toEqual({ servers: [], bad: 0 });
    expect(readServers({ name: 'a' })).toEqual({ servers: [], bad: 0 });
  });

  it.each([
    'https://example.com/mcp',
    'http://127.0.0.1:3845/mcp',
    'http://localhost:1/mcp',
    'http://[::1]:1/mcp',
  ])('allows %s when checking an address', (address) => {
    expect(checkAddress(address).href).toBe(new URL(address).href);
  });

  it.each([
    'http://example.com/mcp',
    'http://localhost.example.com/mcp',
    'https://user:pass@example.com/mcp',
    'file:///etc/passwd',
    'not an address',
  ])('refuses %s when checking an address', (address) => {
    expect(() => checkAddress(address)).toThrow(McpError);
  });
});
