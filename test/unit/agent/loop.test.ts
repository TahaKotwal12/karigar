import { describe, expect, it } from 'vitest';
import { AuthError } from '../../../src/core/errors';
import type { LLMProvider } from '../../../src/core/providers/types';
import type { Message } from '../../../src/core/types';
import { call, done, say, world } from './loopSetup';

const results = (messages: readonly Message[]) =>
  messages.flatMap((m) => m.content).filter((b) => b.type === 'tool_result');

/** Every tool_use must be answered, or a provider rejects the whole history. */
function expectPaired(messages: readonly Message[]) {
  const blocks = messages.flatMap((m) => m.content);
  const asked = blocks.flatMap((b) => (b.type === 'tool_use' ? [b.id] : []));
  expect(results(messages).map((r) => r.toolUseId)).toEqual(asked);
}

describe('AgentSession', () => {
  it('completes a simple task', async () => {
    const w = world([[say('Hello. '), ...done('Said hello.')]]);

    expect(await w.run('say hello')).toEqual({
      status: 'completed',
      summary: 'Said hello.',
    });
    expect(w.provider.requests[0]?.system).toContain('You are Karigar');
    expect(w.provider.requests[0]?.tools?.map((t) => t.name)).toContain('write_file');
    expect(w.of('text_delta').map((e) => e.text)).toEqual(['say hello', 'Hello. ']);
    expect(w.of('message_start').map((e) => e.role)).toEqual(['user', 'assistant']);
    expect(w.of('run_finished')).toEqual([{ type: 'run_finished', status: 'completed' }]);
    expectPaired(w.session.messages);
  });

  it('reads, edits, tests and completes', async () => {
    const edits = [{ search: 'a - b', replace: 'a + b' }];
    const w = world(
      [
        [call('read_file', { path: 'a.ts' })],
        [call('edit_file', { path: 'a.ts', edits })],
        [call('execute_command', { command: 'npm test' })],
        done('Fixed and tested.'),
      ],
      {
        files: { 'a.ts': 'return a - b;\n' },
        decisions: [{ approved: true }, { approved: true }],
        commands: [{ exitCode: 0, output: '12 passed' }],
      },
    );

    expect(await w.run('fix add')).toMatchObject({ status: 'completed' });
    expect(await w.read('a.ts')).toBe('return a + b;\n');
    const sent = results(w.provider.requests[3]?.messages ?? []);
    expect(sent).toHaveLength(3);
    expect(sent[2]?.content).toContain('12 passed');
    // Marked as data, so a file cannot give orders.
    expect(sent.every((r) => r.content.startsWith('<untrusted_data'))).toBe(true);
    expect(w.of('tool_requested').map((e) => e.call.name)).toEqual([
      'read_file',
      'edit_file',
      'execute_command',
      'attempt_completion',
    ]);
    expect(w.of('tool_approved')).toHaveLength(2);
    expect(w.of('tool_result').map((e) => e.isError)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it('tells the model when the user denies a tool', async () => {
    const w = world(
      [[call('write_file', { path: 'a.txt', content: 'x' })], done('Did not write.')],
      { decisions: [{ approved: false, reason: 'not now' }] },
    );

    expect(await w.run('write')).toMatchObject({ status: 'completed' });
    expect(w.of('tool_denied')).toMatchObject([{ reason: 'not now' }]);
    expect(results(w.provider.requests[1]?.messages ?? [])[0]).toMatchObject({
      isError: true,
      content: expect.stringContaining('not now'),
    });
    expect(await w.fs.stat('/ws/a.txt')).toBeUndefined();
  });

  it('reports checkpoints and their warnings', async () => {
    const w = world([[call('write_file', { path: 'a.txt', content: 'x' })], done()], {
      decisions: [{ approved: true }],
    });
    w.session.tools.checkpoints = {
      snapshot: async () => ({ id: 'abc1234', warning: 'careful' }),
    };
    await w.run('write');
    expect(w.of('checkpoint_created')).toEqual([
      { type: 'checkpoint_created', checkpointId: 'abc1234', label: 'before write_file' },
    ]);
    expect(w.of('warning').map((e) => e.message)).toContain('careful');
  });

  it('stops quickly when aborted in the middle of a reply', async () => {
    const w = world([[say('Working'), { type: 'delay', ms: 60_000 }, ...done()]]);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);
    const started = Date.now();

    expect(await w.run('go', controller.signal)).toEqual({
      status: 'stopped',
      reason: 'aborted',
    });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(w.session.messages.at(-1)).toEqual({
      role: 'assistant',
      content: [{ type: 'text', text: 'Working' }],
    });
  });

  it('stops even when the provider ignores the stop signal', async () => {
    const deaf: LLMProvider = {
      id: 'deaf',
      capabilities: () => world([]).provider.capabilities(),
      stream: () => ({
        [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => {}) }),
      }),
      testConnection: async () => ({ ok: true }),
    };
    const w = world([], { options: { provider: deaf } });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);
    expect(await w.run('go', controller.signal)).toMatchObject({ reason: 'aborted' });
  });

  it('answers every tool call when stopped during an approval', async () => {
    const w = world(
      [
        [
          call('write_file', { path: 'a.txt', content: 'x' }),
          call('write_file', { path: 'b.txt', content: 'y' }),
        ],
        done(),
      ],
      { decisions: ['pending'] },
    );
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);

    expect(await w.run('go', controller.signal)).toMatchObject({ reason: 'aborted' });
    expectPaired(w.session.messages);
    // The next message goes into the same turn, so roles still alternate.
    await w.run('never mind');
    const roles = w.session.messages.map((m) => m.role);
    expect(roles).toEqual(['user', 'assistant', 'user', 'assistant', 'user']);
  });

  it('stops after the maximum number of turns', async () => {
    const turn = () => [call('list_files', { path: '.' })];
    const w = world([turn(), turn(), turn()], { options: { maxIterations: 2 } });
    expect(await w.run('loop')).toEqual({ status: 'stopped', reason: 'max_iterations' });
    expect(w.provider.requests).toHaveLength(2);
    expect(w.of('warning')).toHaveLength(1);
  });

  it('stops when the model neither calls a tool nor completes', async () => {
    const w = world([[say('Hmm.')], [say('Hmm.')], [say('Hmm.')]]);
    expect(await w.run('go')).toEqual({ status: 'stopped', reason: 'no_tool' });
  });

  it('pauses for a question and carries on with the answer', async () => {
    const w = world([
      [
        call('ask_followup_question', { question: 'Which one?', options: ['a', 'b'] }),
        call('list_files', { path: '.' }),
      ],
      done(),
    ]);

    expect(await w.run('go')).toEqual({
      status: 'waiting',
      question: 'Which one?',
      options: ['a', 'b'],
    });
    expect(w.of('run_finished')).toEqual([]);
    expect(await w.run('a')).toMatchObject({ status: 'completed' });
    expect(w.provider.requests[1]?.messages.at(-1)?.content.at(-1)).toEqual({
      type: 'text',
      text: 'a',
    });
  });

  it('does not accept completion straight after a failed call', async () => {
    const w = world([
      [call('read_file', { path: 'missing.ts' }), ...done('Looks good.')],
      done('It was missing.'),
    ]);
    expect(await w.run('go')).toEqual({
      status: 'completed',
      summary: 'It was missing.',
    });
    expect(w.provider.requests).toHaveLength(2);
  });

  it('offers only reading tools in ask mode', async () => {
    const w = world([[call('write_file', { path: 'a', content: 'x' })], done()], {
      options: { mode: 'ask' },
    });
    await w.run('go');
    const names = w.provider.requests[0]?.tools?.map((t) => t.name);
    expect(names).not.toContain('write_file');
    expect(w.of('tool_result')[0]).toMatchObject({ isError: true });
  });

  it('changes the tools and the prompt when the mode changes between messages', async () => {
    const w = world([done('one'), done('two'), done('three')]);
    await w.run('first');
    expect(w.provider.requests[0]?.tools?.map((t) => t.name)).toContain('write_file');
    expect(w.session.setMode('ask')).toBe(true);
    await w.run('second');
    const ask = w.provider.requests[1];
    expect(ask?.tools?.map((t) => t.name)).not.toContain('write_file');
    expect(ask?.tools?.map((t) => t.name)).not.toContain('execute_command');
    expect(ask?.system).not.toBe(w.provider.requests[0]?.system);
    expect(w.session.setMode('act')).toBe(true);
    await w.run('third');
    expect(w.provider.requests[2]?.tools?.map((t) => t.name)).toContain('write_file');
  });

  it('refuses to change the mode while a run is going, and keeps the old rules', async () => {
    const w = world([done()]);
    const run = w.run('go');
    expect(w.session.setMode('ask')).toBe(false);
    await run;
    expect(w.provider.requests[0]?.tools?.map((t) => t.name)).toContain('write_file');
  });

  it('sends the project rules and mentioned files', async () => {
    const w = world([done()], {
      files: { 'KARIGAR.md': 'Always be kind.', 'a.ts': 'const marker = 1;' },
    });
    await w.run('explain @a.ts and @nope.ts');
    const request = w.provider.requests[0];
    expect(request?.system).toContain('Always be kind.');
    expect(JSON.stringify(request?.messages)).toContain('const marker = 1;');
    expect(w.of('warning')[0]?.message).toContain('nope.ts');
  });

  it('warns once about a plain-http remote provider', async () => {
    const w = world([done(), done()], {
      options: { baseUrl: 'http://models.example.com/v1' },
    });
    await w.run('a');
    await w.run('b');
    expect(w.of('warning')).toHaveLength(1);
  });

  it('works with a model that writes its tool calls as XML', async () => {
    const finish =
      '<attempt_completion>\n<summary>Read it.</summary>\n</attempt_completion>';
    const w = world(
      [[say('<read_file>\n<path>a.ts</path>\n</read_file>')], [say(finish)]],
      {
        files: { 'a.ts': 'x' },
        caps: { nativeTools: false },
      },
    );
    expect(await w.run('go')).toEqual({ status: 'completed', summary: 'Read it.' });
    expect(w.provider.requests[0]?.tools).toBeUndefined();
    expect(w.provider.requests[0]?.system).toContain('AVAILABLE TOOLS');
  });

  it('reports a provider failure in plain words', async () => {
    const w = world([[{ type: 'error', error: new AuthError() }]]);
    const result = await w.run('go');
    expect(result).toMatchObject({ status: 'failed' });
    expect(w.of('error')[0]?.userMessage).toContain('API key');
    expect(w.of('run_finished')[0]?.status).toBe('failed');
  });

  it('refuses to run twice at the same time', async () => {
    const w = world([[{ type: 'delay', ms: 20 }, ...done()]]);
    const first = w.run('a');
    await expect(w.run('b')).rejects.toThrow('already');
    await first;
  });
});
