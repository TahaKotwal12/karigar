import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import { createToolRegistry } from '../../../src/core/tools';
import { ToolRegistry } from '../../../src/core/tools/registry';
import { toToolDefinitions } from '../../../src/core/tools/schema';
import { defineTool, type Tool } from '../../../src/core/tools/types';
import { setup } from './setup';

const fake = (name: string, risk: Tool['risk'], run: () => string): Tool =>
  defineTool({
    name,
    description: 'test',
    risk,
    inputSchema: z.strictObject({}),
    run: async () => ({ ok: true, content: run() }),
  });

describe('registry', () => {
  it('offers the nine built-in tools to the agent', () => {
    const names = createToolRegistry()
      .toolsFor('agent')
      .map((tool) => tool.name);
    expect(names).toEqual([
      'read_file',
      'list_files',
      'search_files',
      'write_file',
      'edit_file',
      'create_document',
      'execute_command',
      'ask_followup_question',
      'attempt_completion',
    ]);
  });

  it.each(['planner', 'architect', 'reviewer', 'ask'])(
    'gives %s no writing or running tools',
    async (role) => {
      const registry = new ToolRegistry();
      let ran = false;
      registry.register(fake('peek', 'read', () => 'ok'));
      registry.register(
        fake('poke', 'write', () => {
          ran = true;
          return 'ok';
        }),
      );
      registry.register(fake('boom', 'exec', () => 'ok'));
      expect(registry.toolsFor(role).map((t) => t.name)).toEqual(['peek']);
      const result = await registry.execute('poke', {}, role, setup().context);
      expect(result.ok).toBe(false);
      expect(ran).toBe(false);
    },
  );

  it('gives an unknown role nothing', () => {
    expect(createToolRegistry().toolsFor('stranger')).toEqual([]);
    expect(createToolRegistry().toolsFor('constructor')).toEqual([]);
  });

  it('refuses a second tool with the same name', () => {
    const registry = new ToolRegistry();
    registry.register(fake('a', 'read', () => ''));
    expect(() => registry.register(fake('a', 'read', () => ''))).toThrow('already');
    expect(registry.get('a')?.name).toBe('a');
    expect(registry.get('b')).toBeUndefined();
  });

  it('names the available tools when the model invents one', async () => {
    const result = await setup().run('delete_everything', {});
    expect(result.ok).toBe(false);
    expect(result.content).toContain('read_file');
  });

  it.each([
    [{}, 'path'],
    [{ path: 5 }, 'path'],
    [{ path: 'a', startLine: 0 }, 'startLine'],
    [{ path: 'a', file: 'b' }, 'file'],
    [null, 'object'],
  ])('says which input is wrong for %j', async (input, words) => {
    const result = await setup().run('read_file', input);
    expect(result.ok).toBe(false);
    expect(result.content).toContain('read_file');
    expect(result.content).toContain(words);
  });

  it('caps oversized output', async () => {
    const registry = new ToolRegistry();
    registry.register(fake('loud', 'read', () => 'x'.repeat(500_000)));
    const result = await registry.execute('loud', {}, 'agent', setup().context);
    expect(result.content.length).toBeLessThan(151_000);
    expect(result.content).toContain('cut off');
  });

  it('turns a crash into a message and hides secrets in it', async () => {
    const registry = new ToolRegistry();
    registry.register(
      fake('crash', 'read', () => {
        throw new Error('bad key sk-abcdefghijklmnopqrstuvwx');
      }),
    );
    const result = await registry.execute('crash', {}, 'agent', setup().context);
    expect(result.ok).toBe(false);
    expect(result.content).toContain('crash failed');
    expect(result.content).not.toContain('sk-abc');
  });
});

describe('control tools', () => {
  it('returns a question for the user', async () => {
    const result = await setup().run('ask_followup_question', {
      question: 'Which one?',
      options: ['a', 'b'],
    });
    expect(result.signal).toEqual({
      type: 'ask',
      question: 'Which one?',
      options: ['a', 'b'],
    });
  });

  it('returns completion with the summary', async () => {
    const result = await setup().run('attempt_completion', { summary: 'Done.' });
    expect(result).toMatchObject({
      ok: true,
      signal: { type: 'complete', summary: 'Done.' },
    });
  });

  it('refuses an empty summary', async () => {
    expect((await setup().run('attempt_completion', { summary: '' })).ok).toBe(false);
  });
});

describe('schema', () => {
  it('turns every built-in tool into JSON Schema', () => {
    const definitions = toToolDefinitions(createToolRegistry().toolsFor('agent'));
    const read = definitions[0]?.inputSchema;
    expect(read).toMatchObject({
      type: 'object',
      required: ['path'],
      properties: { startLine: { type: 'integer' } },
    });
    expect(read).not.toHaveProperty('$schema');
  });
});
