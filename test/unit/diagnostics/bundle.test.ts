import { assert, describe, expect, it } from 'vitest';
import { buildBundle, type BundleInput } from '../../../src/core/diagnostics/bundle';
import { newId } from '../../../src/core/ids';
import { createRedactor } from '../../../src/core/safety/redact';
import type { AgentEvent } from '../../../src/core/types';

const SAVED_KEY = 'plain-looking-saved-key-12345';
const SHAPED_KEY = 'sk-abcdefghijklmnopqrstuvwxyz123456';
const PRIVATE = 'PRIVATE-WORDS-from-my-project';

const events: AgentEvent[] = [
  { type: 'text_delta', messageId: 'm', text: PRIVATE },
  { type: 'reasoning_delta', messageId: 'm', text: PRIVATE },
  {
    type: 'history',
    from: 0,
    messages: [{ role: 'user', content: [{ type: 'text', text: PRIVATE }] }],
  },
  {
    type: 'tool_requested',
    call: { id: '1', name: 'write_file', input: { path: PRIVATE, content: PRIVATE } },
  },
  { type: 'tool_result', toolUseId: '1', content: PRIVATE, isError: true },
  { type: 'tool_denied', toolUseId: '1', reason: PRIVATE },
  { type: 'run_waiting', question: PRIVATE },
  { type: 'retry', taskId: 't1', attempt: 2, reason: PRIVATE },
  {
    type: 'verify_result',
    command: `TOKEN=${SHAPED_KEY} npm test`,
    passed: false,
    exitCode: 1,
    outputTail: PRIVATE,
  },
  { type: 'gate_waiting', gateId: 'g', kind: 'budget', message: PRIVATE },
  // Real warnings quote the model, the person and their files.
  { type: 'warning', message: `The planner asked a question: ${PRIVATE}` },
  { type: 'warning', message: `Baseline run: They said: ${PRIVATE}` },
  { type: 'role_started', role: PRIVATE, taskId: PRIVATE },
  { type: 'tool_requested', call: { id: '2', name: PRIVATE, input: {} } },
  { type: 'error', userMessage: 'It broke.', retryable: false },
];

const input = (extra: Partial<BundleInput> = {}): BundleInput => ({
  versions: { karigar: '0.0.1', vscode: '1.146.0', node: '22.0.0', platform: 'win32' },
  config: {
    providers: [
      {
        id: 'mine',
        presetId: 'custom',
        adapter: 'openai-compatible',
        baseUrl: 'https://user:hunter2@llm.example.test/v1?key=abc123456789',
        defaultModel: 'big-model',
      },
    ],
    models: {},
    roles: {},
    problems: [],
  },
  settings: { testCommand: `npm test -- ${SHAPED_KEY}`, demoMode: false },
  chat: { events },
  pipeline: { status: 'failed', events },
  logs: [`[error] could not read C:\\Users\\Sam\\secret-project with ${SAVED_KEY}`],
  home: 'C:\\Users\\Sam',
  redact: createRedactor([SAVED_KEY]),
  ...extra,
});

describe('debug bundle', () => {
  it('holds no key, password or text from the chat', () => {
    const text = buildBundle(input());

    for (const secret of [SAVED_KEY, SHAPED_KEY, PRIVATE, 'hunter2', 'abc123456789']) {
      expect(text).not.toContain(secret);
    }
  });

  it.each([
    'C:\\Users\\Sam\\a',
    'c:/users/sam/b',
    '/c:/Users/Sam/c',
    'file:///c%3A/Users/Sam/p/a.ts',
    'C%3A%5CUsers%5CSam%5Cx',
    '/c/Users/Sam/p',
    '/mnt/c/Users/Sam/p',
    'commit by Sam <x>',
  ])('keeps the user name out of %s', (line) => {
    const text = buildBundle(input({ logs: [line] }));

    expect(text.toLowerCase()).not.toContain('sam');
    expect(text).toContain('~');
  });

  it.each([
    ['C:\\Users\\Samantha', 'C:\\Users\\SAMANT~1\\AppData', 'samant'],
    ['C:\\Users\\Jo Smith', 'file:///c%3A/Users/Jo%20Smith/a', 'smith'],
    ['/home/dana', 'at /home/dana/x.js:1:1', 'dana'],
    [
      'C:\\Users\\André Müller',
      'file:///c%3A/Users/Andr%C3%A9%20M%C3%BCller/a.ts',
      'ller',
    ],
    ['C:\\Users\\José', 'file:///c%3A/Users/Jos%C3%A9/a.ts', '%c3%a9'],
    ['/home/dana', '/home/Ren%C3%A9e/other-person', '%c3%a9'],
    ['D:\\profiles\\Dana', 'in D:\\profiles\\Dana\\x', 'dana'],
  ])('keeps the name of %s out of %s', (home, line, name) => {
    const text = buildBundle(input({ home, logs: [line] }));

    expect(text.toLowerCase()).not.toContain(name);
  });

  it.each([
    ['admin:hunter2secret@llm.local:11434/v1', '[not a web address]'],
    ['localhost:11434/v1', '[not a web address]'],
    ['https://gw.example.test/proxy/9f8e7d6c5b4a/v1', 'https://gw.example.test/…'],
    ['https://api.openai.com/v1', 'https://api.openai.com/v1'],
  ])('writes the address %s as %s', (baseUrl, shown) => {
    const made = input();
    const [provider] = made.config.providers;
    assert(provider);
    provider.baseUrl = baseUrl;
    provider.presetId = baseUrl.includes('openai.com') ? 'openai' : 'custom';

    const text = buildBundle(made);

    expect(JSON.parse(text).providers[0].address).toBe(shown);
    expect(text).not.toContain('hunter2secret');
  });

  it('keeps the id Karigar gave a task, so its tries can be matched', () => {
    const taskId = newId();

    const bundle = JSON.parse(
      buildBundle(
        input({ chat: { events: [{ type: 'retry', taskId, attempt: 1, reason: '' }] } }),
      ),
    );

    expect(bundle.lastChat.events[0].taskId).toBe(taskId);
  });

  it('keeps its own field names when the user is called like one of them', () => {
    const bundle = JSON.parse(buildBundle(input({ home: '/home/node' })));

    expect(bundle.versions.node).toBe('22.0.0');
  });

  it('hides the user name in the names the person gave their models', () => {
    const made = input({ home: '/home/dana' });
    made.config.models = {
      'dana-laptop': { providerId: 'mine', model: 'm', toolStrategy: 'auto', caps: {} },
    };

    const text = buildBundle(made);

    expect(text).not.toContain('dana');
    expect(Object.keys(JSON.parse(text).models)).toEqual(['~-laptop']);
  });

  it('keeps known tool and role names, and hides invented ones', () => {
    const bundle = JSON.parse(
      buildBundle(
        input({
          chat: {
            events: [
              { type: 'role_started', role: 'developer', taskId: 'T2' },
              { type: 'tool_requested', call: { id: '1', name: 'acme_sync', input: {} } },
              { type: 'role_started', role: 'bluebird' },
            ],
          },
        }),
      ),
    );

    expect(bundle.lastChat.events).toEqual([
      { type: 'role_started', role: 'developer', taskId: 'T2' },
      { type: 'tool_requested', tool: 'unknown' },
      { type: 'role_started', role: 'custom' },
    ]);
  });

  it('is still made when a saved event is damaged', () => {
    const damaged = [{ type: 'tool_requested' }] as unknown as AgentEvent[];

    const bundle = JSON.parse(buildBundle(input({ chat: { events: damaged } })));

    expect(bundle.lastChat.events).toEqual([{ type: 'unreadable' }]);
  });

  it('says what happened: versions, providers, models, events and logs', () => {
    const bundle = JSON.parse(buildBundle(input()));

    expect(bundle.versions.karigar).toBe('0.0.1');
    expect(bundle.providers[0]).toMatchObject({
      id: 'mine',
      // Not a ready-made provider: its path may hold a token, so only the server.
      address: 'https://llm.example.test/…',
      model: 'big-model',
    });
    const seen = bundle.lastChat.events;
    expect(seen).toContainEqual({ type: 'tool_requested', tool: 'write_file' });
    expect(seen).toContainEqual({ type: 'tool_result', isError: true });
    expect(seen).toContainEqual({
      type: 'error',
      userMessage: 'It broke.',
      retryable: false,
    });
    expect(bundle.lastPipelineRun.status).toBe('failed');
    expect(bundle.logs[0]).toContain('could not read ~');
  });

  it('leaves out the streamed words altogether and keeps only the last 200 events', () => {
    const many: AgentEvent[] = Array.from({ length: 500 }, (_, i) => ({
      type: 'retry',
      taskId: 't',
      attempt: i,
      reason: '',
    }));

    const bundle = JSON.parse(
      buildBundle(input({ chat: { events: [...events, ...many] } })),
    );

    expect(bundle.lastChat.events).toHaveLength(200);
    expect(bundle.lastChat.events.at(-1).attempt).toBe(499);
  });

  it('works when there is no chat, run or log yet', () => {
    const bundle = JSON.parse(
      buildBundle(input({ chat: undefined, pipeline: undefined, logs: [] })),
    );

    expect(bundle.lastChat).toBeNull();
    expect(bundle.lastPipelineRun).toBeNull();
  });
});
