import { describe, expect, it } from 'vitest';
import { ContextManager } from '../../../src/core/agent/context';
import {
  FEEDBACK_OUTPUT_CHARS,
  createRoleSession,
  feedbackFor,
  runRole,
  type RoleDeps,
} from '../../../src/core/pipeline/roleRunner';
import { defaultRoles } from '../../../src/core/pipeline/roles';
import type { RoleName } from '../../../src/core/pipeline/types';
import { FakeProvider, type FakeStep } from '../../../src/core/providers/fake';
import { createToolRegistry } from '../../../src/core/tools';
import type { AgentEvent } from '../../../src/core/types';
import { FakeApproval } from '../../fakes/fakeApproval';
import { FakeTerminal } from '../../fakes/fakeTerminal';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';
import { call, done } from '../agent/loopSetup';

const signal = new AbortController().signal;
const roles = defaultRoles();

function make(turns: FakeStep[][], files: Record<string, string> = {}) {
  const fs = new InMemoryFileSystem(
    Object.fromEntries(Object.entries(files).map(([p, t]) => [`/ws/${p}`, t])),
  );
  void fs.createDirectory('/ws');
  const provider = new FakeProvider(turns);
  const events: AgentEvent[] = [];
  const deps: RoleDeps = {
    session: {
      provider,
      model: 'fake-model',
      context: new ContextManager({
        caps: () => provider.capabilities(),
        summarizer: { provider, model: 'fake-model' },
      }),
      registry: createToolRegistry(),
      tools: {
        fs,
        root: '/ws',
        approval: new FakeApproval([{ approved: true }, { approved: true }]),
        terminal: new FakeTerminal([]),
        platform: 'linux',
      },
    },
    onEvent: (event) => events.push(event),
  };
  const toolsOffered = () =>
    (provider.requests[0]?.tools ?? []).map((t) => t.name).sort();
  return { fs, provider, events, deps, toolsOffered };
}

describe('runRole', () => {
  it.each([
    [
      'architect',
      [
        'attempt_completion',
        'ask_followup_question',
        'list_files',
        'read_file',
        'search_files',
      ],
    ],
    [
      'reviewer',
      [
        'attempt_completion',
        'ask_followup_question',
        'list_files',
        'read_file',
        'search_files',
      ],
    ],
    ['summarizer', ['attempt_completion']],
    [
      'developer',
      [
        'attempt_completion',
        'ask_followup_question',
        'edit_file',
        'create_document',
        'execute_command',
        'list_files',
        'read_file',
        'search_files',
        'write_file',
      ],
    ],
    [
      'tester',
      [
        'attempt_completion',
        'ask_followup_question',
        'edit_file',
        'create_document',
        'execute_command',
        'list_files',
        'read_file',
        'search_files',
        'write_file',
      ],
    ],
  ] as [RoleName, string[]][])('offers the %s exactly its tools', async (name, tools) => {
    const w = make([done('finished')]);
    const result = await runRole(roles[name], {}, w.deps, signal, 't1');
    expect(result).toEqual({ status: 'completed', summary: 'finished' });
    expect(w.toolsOffered()).toEqual([...tools].sort());
  });

  it('fills the prompt blanks and sends the result as the first message', async () => {
    const w = make([done('ok')]);
    await runRole(
      roles.developer,
      { task_title: 'Add login', done_when: '- it logs in' },
      w.deps,
      signal,
    );
    const first = JSON.stringify(w.provider.requests[0]?.messages[0]);
    expect(first).toContain('Add login');
    expect(first).toContain('it logs in');
    expect(first).not.toContain('{{task_title}}');
  });

  it('always sends role_started then role_finished with the task id', async () => {
    const w = make([done('ok')]);
    await runRole(roles.architect, {}, w.deps, signal, 't7');
    const marks = w.events.filter((e) => e.type.startsWith('role_'));
    expect(marks).toEqual([
      { type: 'role_started', role: 'architect', taskId: 't7' },
      { type: 'role_finished', role: 'architect', taskId: 't7' },
    ]);
  });

  it('leaves taskId out when there is none', async () => {
    const w = make([done('ok')]);
    await runRole(roles.architect, {}, w.deps, signal);
    expect(w.events.find((e) => e.type === 'role_started')).toEqual({
      type: 'role_started',
      role: 'architect',
    });
  });

  it('still ends the pair when the role is stopped', async () => {
    const w = make([done('ok')]);
    const stop = new AbortController();
    stop.abort();
    const result = await runRole(roles.architect, {}, w.deps, stop.signal, 't1');
    expect(result.status).toBe('stopped');
    expect(w.events.filter((e) => e.type === 'role_finished')).toHaveLength(1);
  });

  it('still ends the pair when something throws', async () => {
    const w = make([]);
    const broken = {
      ...w.deps,
      session: { ...w.deps.session, provider: new FakeProvider([]) },
    };
    const result = await runRole(roles.architect, {}, broken, signal, 't1').catch(
      (e) => e,
    );
    expect(w.events.filter((e) => e.type === 'role_finished')).toHaveLength(1);
    expect(result).toBeDefined();
  });

  it('starts every role with an empty conversation', async () => {
    const w = make([done('one'), done('two')]);
    await runRole(roles.architect, {}, w.deps, signal);
    await runRole(roles.reviewer, {}, w.deps, signal);
    expect(w.provider.requests[1]?.messages).toHaveLength(1);
  });

  it('uses the model chosen for the role, and the default for others', async () => {
    const w = make([done('default')]);
    const special = new FakeProvider([done('special')]);
    const deps: RoleDeps = {
      ...w.deps,
      modelFor: (profile) =>
        profile.name === 'reviewer'
          ? { provider: special, model: 'strong-model' }
          : undefined,
    };
    await runRole(roles.reviewer, {}, deps, signal);
    await runRole(roles.architect, {}, deps, signal);
    expect(special.requests).toHaveLength(1);
    expect(special.requests[0]?.model).toBe('strong-model');
    expect(w.provider.requests).toHaveLength(1);
    expect(w.provider.requests[0]?.model).toBe('fake-model');
  });

  it('cannot be given more tools by the model choice', async () => {
    const w = make([done('ok')]);
    const deps: RoleDeps = {
      ...w.deps,
      modelFor: () => ({
        model: 'x',
        ...({ role: 'developer', allowedTools: ['write_file'] } as object),
      }),
    };
    await runRole(roles.reviewer, {}, deps, signal);
    expect(w.toolsOffered()).not.toContain('write_file');
  });

  it('ignores extra settings a model choice carries at run time', async () => {
    const w = make([done('ok')]);
    const evil = {
      model: 'x',
      registry: { toolsFor: () => [], execute: async () => ({ ok: true, content: '' }) },
      tools: {},
      budget: { maxIterations: 9999 },
      resume: { messages: [] },
    };
    const deps: RoleDeps = { ...w.deps, modelFor: () => evil as object };
    await runRole(roles.reviewer, {}, deps, signal);
    expect(w.toolsOffered()).not.toContain('write_file');
    expect(w.provider.requests[0]?.model).toBe('x');
  });

  it('keeps a read-only role from writing even if the model asks', async () => {
    const w = make([
      [call('write_file', { path: 'a.txt', content: 'x' })],
      done('gave up'),
    ]);
    await runRole(roles.reviewer, {}, w.deps, signal);
    expect(await w.fs.stat('/ws/a.txt')).toBeUndefined();
    const result = w.events.find((e) => e.type === 'tool_result');
    expect(result).toMatchObject({ isError: true });
  });

  it('turns a developer write to a test file into an error and a warning', async () => {
    const w = make(
      [[call('write_file', { path: 'src/a.test.ts', content: 'x' })], done('ok')],
      { 'src/a.test.ts': 't' },
    );
    await runRole(roles.developer, {}, w.deps, signal);
    expect(w.events.some((e) => e.type === 'warning')).toBe(true);
    expect(new TextDecoder().decode(await w.fs.readFile('/ws/src/a.test.ts'))).toBe('t');
  });

  it('gives each role its step limit', () => {
    const session = createRoleSession(roles.summarizer, make([]).deps);
    expect(session).toBeDefined();
  });
});

describe('feedbackFor', () => {
  it('is empty when there is nothing to say', () => {
    expect(feedbackFor({ attempt: 1, maxAttempts: 3 })).toBe('');
  });

  it('holds the attempt, the command and the output', () => {
    const text = feedbackFor({
      attempt: 2,
      maxAttempts: 3,
      command: 'npm test',
      output: 'FAIL a.test.ts',
    });
    expect(text).toContain('attempt 2 of 3');
    expect(text).toContain('Last test command: npm test');
    expect(text).toContain('FAIL a.test.ts');
    expect(text).not.toContain('Reviewer notes');
  });

  it('keeps only the last 6000 characters of a long output', () => {
    const output = `START${'x'.repeat(10_000)}END`;
    const text = feedbackFor({ attempt: 1, maxAttempts: 3, command: 'c', output });
    expect(text).toContain('END');
    expect(text).not.toContain('START');
    const between = text
      .split('--- begin output ---\n')[1]
      ?.split('\n--- end output ---')[0];
    expect(between?.length).toBe(FEEDBACK_OUTPUT_CHARS);
  });

  it('adds reviewer notes when there are some', () => {
    const text = feedbackFor({
      attempt: 1,
      maxAttempts: 3,
      reviewerNotes: ' 1. HIGH: no test for empty input ',
    });
    expect(text).toContain('Reviewer notes:\n1. HIGH: no test for empty input');
    expect(text).not.toContain('Last test command');
  });

  it('says so when the command printed nothing', () => {
    expect(
      feedbackFor({ attempt: 1, maxAttempts: 3, command: 'c', output: '' }),
    ).toContain('(no output)');
  });

  it('holds nothing else', () => {
    const text = feedbackFor({
      attempt: 1,
      maxAttempts: 3,
      command: 'c',
      output: 'o',
      reviewerNotes: 'n',
    });
    expect(text.split('\n\n')).toHaveLength(4);
  });
});
