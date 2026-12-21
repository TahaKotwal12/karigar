import { describe, expect, it } from 'vitest';
import { McpError } from '../../../src/core/errors';
import type { McpTransport } from '../../../src/core/mcp/client';
import { mcpTools, toolName } from '../../../src/core/mcp/tools';
import type { ApprovalDecision } from '../../../src/core/ports';
import { ToolRegistry } from '../../../src/core/tools/registry';
import { toToolDefinitions } from '../../../src/core/tools/schema';
import type { ToolContext } from '../../../src/core/tools/types';
import { FakeApproval } from '../../fakes/fakeApproval';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function setup(reply: unknown, decisions: ApprovalDecision[] = [{ approved: true }]) {
  const calls: { method: string; params: object }[] = [];
  const transport: McpTransport = {
    async request(method, params) {
      calls.push({ method, params });
      if (reply instanceof Error) throw reply;
      return reply;
    },
    async notify() {},
    close() {},
  };
  const info = {
    name: 'get.design',
    description: 'd'.repeat(5000),
    inputSchema: {
      $schema: 'x',
      type: 'object',
      properties: { id: { type: 'string' } },
    },
  };
  const registry = new ToolRegistry();
  mcpTools('figma', [info], transport).forEach((t) => registry.register(t));
  const approval = new FakeApproval(decisions);
  const context: ToolContext = {
    fs: new InMemoryFileSystem({}),
    root: '/ws',
    approval,
    platform: 'linux',
    session: { sensitiveWritten: false },
  };
  const name = 'mcp__figma__get_design';
  const run = (input: unknown = { id: '1' }, role = 'agent') =>
    registry.execute(name, input, role, context);
  return { calls, registry, approval, context, run };
}

const words = { content: [{ type: 'text', text: 'done' }] };

describe('mcp/tools', () => {
  it('makes a safe short name when the parts have other characters', () => {
    expect(toolName('a', 'x.y z')).toBe('mcp__a__x_y_z');
    expect(toolName('a', 'n'.repeat(100))).toHaveLength(64);
  });

  it('shows the model the server schema and a cut description', () => {
    const [spec] = toToolDefinitions(setup(words).registry.toolsFor('agent'));
    expect(spec!.inputSchema).toEqual({
      type: 'object',
      properties: { id: { type: 'string' } },
    });
    expect(spec!.description.length).toBeLessThan(1100);
  });

  it.each(['ask', 'planner', 'architect', 'reviewer'])(
    'is not offered when the role is %s',
    (role) => {
      expect(setup(words).registry.toolsFor(role)).toEqual([]);
    },
  );

  it('asks first, then calls the server with the real tool name', async () => {
    const { run, calls, approval, context } = setup(words);
    const outcome = await run();
    expect(outcome).toMatchObject({ ok: true, content: 'done' });
    expect(approval.requests[0]).toMatchObject({
      kind: 'tool',
      server: 'figma',
      tool: 'get.design',
      args: expect.stringContaining('"id": "1"') as string,
    });
    expect(calls).toEqual([
      { method: 'tools/call', params: { name: 'get.design', arguments: { id: '1' } } },
    ]);
    expect(context.session?.sensitiveWritten).toBe(true);
  });

  it('does not call the server when the user says no', async () => {
    const { run, calls } = setup(words, [{ approved: false, reason: 'not now' }]);
    const outcome = await run();
    expect(outcome.ok).toBe(false);
    expect(outcome.content).toContain('not now');
    expect(calls).toEqual([]);
  });

  it('keeps the pictures apart from the words', async () => {
    const reply = {
      content: [
        { type: 'image', data: PNG, mimeType: 'image/png' },
        { type: 'image', data: Buffer.from('not a picture').toString('base64') },
      ],
    };
    const outcome = await setup(reply).run();
    expect(outcome.pictures).toHaveLength(1);
    expect(outcome.content).toContain('1 picture(s) follow');
    expect(outcome.content).toContain('left out');
    expect(outcome.content).not.toContain(PNG);
  });

  it('cuts a very long answer', async () => {
    const reply = { content: [{ type: 'text', text: 'x'.repeat(100_000) }] };
    const outcome = await setup(reply).run();
    expect(outcome.content.length).toBeLessThan(61_000);
    expect(outcome.content).toContain('cut off');
  });

  it('marks the result as failed when the server says it failed', async () => {
    const outcome = await setup({ ...words, isError: true }).run();
    expect(outcome.ok).toBe(false);
  });

  it('tells the model in plain words when the server does not answer', async () => {
    const outcome = await setup(new McpError('connect')).run();
    expect(outcome.ok).toBe(false);
    expect(outcome.content).toContain('did not answer');
  });

  it('does not send a value that looks like a key, and does not ask', async () => {
    const key = `sk-ant-${'a1B2'.repeat(12)}`;
    const { run, approval, calls } = setup(words);
    const outcome = await run({ id: key });
    expect(outcome.ok).toBe(false);
    expect(outcome.content).toContain('looks like a key');
    expect(approval.requests).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('does not send more than it can show on the card', async () => {
    const { run, approval, calls } = setup(words);
    const outcome = await run({ id: 'word '.repeat(5000) });
    expect(outcome.ok).toBe(false);
    expect(outcome.content).toContain('too long to show');
    expect(approval.requests).toEqual([]);
    expect(calls).toEqual([]);
  });
});
