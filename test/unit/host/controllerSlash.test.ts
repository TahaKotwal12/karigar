import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '../../../src/core/types';
import { createSlashRegistry } from '../../../src/core/slash';
import {
  ChatController,
  type Agent,
  type CreateAgent,
} from '../../../src/host/controller';
import type { ToWebview } from '../../../webview/src/protocol';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(options: { trusted?: boolean; rules?: string } = {}) {
  const inputs: string[] = [];
  const modes: string[] = [];
  let emitUsage: (() => void) | undefined;
  let release: (() => void) | undefined;
  let stopped = false;
  const create: CreateAgent = (emit: (event: AgentEvent) => void): Agent => {
    emitUsage = () =>
      emit({
        type: 'usage',
        usage: { in: 1000, out: 200 },
        meter: {
          total: { in: 1000, out: 200, costUsd: 0.01, estimated: false },
          run: { in: 1000, out: 200, costUsd: 0.01, estimated: false },
          spentUsd: 0.01,
        },
      } as AgentEvent);
    return {
      model: () => 'fake-model',
      setMode: (mode) => void modes.push(mode),
      async run(input, signal) {
        inputs.push(input);
        if (input === 'slow') {
          signal.addEventListener('abort', () => (stopped = true));
          await new Promise<void>((resolve) => (release = resolve));
        }
      },
    };
  };
  const controller = new ChatController(create, {
    slash: {
      registry: createSlashRegistry(),
      rules: async () => options.rules ?? 'Rules from KARIGAR.md: be kind.',
    },
    trusted: () => options.trusted ?? true,
  });
  const sent: ToWebview[] = [];
  controller.attach((message) => sent.push(message));
  const type = async (text: string) => {
    controller.receive({ type: 'send', text });
    await settle();
    await settle();
  };
  const texts = () =>
    controller.items.flatMap((item) => (item.kind === 'message' ? [item.text] : []));
  return {
    controller,
    sent,
    inputs,
    modes,
    type,
    texts,
    usage: () => emitUsage?.(),
    release: () => release?.(),
    stopped: () => stopped,
  };
}

describe('ChatController slash commands', () => {
  it('sends the commands to the view for its menu', () => {
    const t = setup();
    t.controller.receive({ type: 'ready' });
    const message = t.sent.find((m) => m.type === 'slash_commands');
    expect(
      message && 'commands' in message && message.commands.map((c) => c.name),
    ).toEqual([
      'ask',
      'act',
      'pipeline',
      'new',
      'stop',
      'restore',
      'cost',
      'rules',
      'model',
      'help',
    ]);
  });

  it('does not treat "/" text as a command when no registry is given', async () => {
    const sent: string[] = [];
    const controller = new ChatController(() => ({
      run: async (input) => void sent.push(input),
    }));
    controller.attach(() => {});
    controller.receive({ type: 'send', text: '/help' });
    await settle();
    expect(sent).toEqual(['/help']);
  });

  it('answers /help itself and does not call the agent', async () => {
    const t = await setup();
    await t.type('/help');
    expect(t.inputs).toEqual([]);
    expect(t.texts()[0]).toBe('/help');
    expect(t.texts()[1]).toContain('/cost');
  });

  it('/ask and /act switch the mode and tell the agent on the next message', async () => {
    const t = setup();
    await t.type('/ask');
    expect(t.controller.mode).toBe('ask');
    await t.type('hello');
    expect(t.modes.at(-1)).toBe('ask');
    await t.type('/act');
    expect(t.controller.mode).toBe('act');
  });

  it('/ask with a question switches the mode, then sends the question as a message', async () => {
    const t = setup();
    await t.type('/ask what does parse do?');
    expect(t.controller.mode).toBe('ask');
    expect(t.inputs).toEqual(['what does parse do?']);
    expect(t.modes.at(-1)).toBe('ask');
  });

  it('/pipeline shows the Pipeline view; /restore says where Restore is', async () => {
    const t = setup();
    await t.type('/pipeline');
    expect(t.controller.mode).toBe('pipeline');
    await t.type('/restore');
    expect(t.texts().join(' ')).toContain('Restore');
  });

  it('/new starts a fresh chat without leaving the command behind', async () => {
    const t = setup();
    await t.type('hello');
    await t.type('/new');
    expect(t.controller.items).toEqual([]);
  });

  it('/stop stops a run that is going', async () => {
    const t = setup();
    t.controller.receive({ type: 'send', text: 'slow' });
    await settle();
    await t.type('/stop');
    expect(t.stopped()).toBe(true);
    t.release();
    await settle();
  });

  it('/cost says what the chat has used, and what it has not', async () => {
    const t = setup();
    await t.type('/cost');
    expect(t.texts()[1]).toContain('Nothing has been used');
    t.usage();
    await t.type('/cost');
    expect(t.texts().at(-1)).toContain('1,200 tokens');
    expect(t.texts().at(-1)).toContain('$0.0100');
  });

  it('/model names the model', async () => {
    const t = setup();
    await t.type('/model');
    expect(t.texts()[1]).toContain('fake-model');
  });

  it('/rules shows the rules, with secrets blacked out', async () => {
    const t = setup({ rules: 'Use key sk-abcdefghijklmnopqrstuvwxyz0123456789 never.' });
    await t.type('/rules');
    expect(t.texts()[1]).toContain('Use key');
    expect(t.texts()[1]).not.toContain('abcdefghijklmnopqrstuvwxyz0123456789');
  });

  it('hands an unknown command back to the box, says why, and does not send it', async () => {
    const t = setup();
    await t.type('/tmp is full');
    expect(t.inputs).toEqual([]);
    expect(t.sent).toContainEqual({ type: 'rejected', text: '/tmp is full' });
    const note = t.controller.items.find((i) => i.kind === 'notice');
    expect(JSON.stringify(note)).toContain('/help');
  });

  it('hands the words back when a mode command is refused', async () => {
    const t = setup({ trusted: false });
    await t.type('/act fix the bug');
    expect(t.sent).toContainEqual({ type: 'rejected', text: '/act fix the bug' });
    expect(t.inputs).toEqual([]);
  });

  it('starts an ordinary message at once, and a stop is not lost while /rules is read', async () => {
    const t = setup();
    t.controller.receive({ type: 'send', text: 'slow' });
    // No wait: the run is already going.
    expect(t.sent.some((m) => m.type === 'running' && m.running)).toBe(true);
    t.controller.receive({ type: 'stop' });
    await settle();
    expect(t.stopped()).toBe(true);
    t.release();
    await settle();
  });

  it('rejects a normal message sent while a run is going', async () => {
    const t = setup();
    t.controller.receive({ type: 'send', text: 'slow' });
    await settle();
    await t.type('another');
    expect(t.sent).toContainEqual({ type: 'rejected', text: 'another' });
    t.release();
    await settle();
  });

  it('sends a path like /etc/hosts to the agent as an ordinary message', async () => {
    const t = setup();
    await t.type('/etc/hosts is wrong');
    expect(t.inputs).toEqual(['/etc/hosts is wrong']);
  });

  it('keeps an untrusted folder in Ask: /act and /pipeline are refused', async () => {
    const t = setup({ trusted: false });
    await t.type('/act');
    await t.type('/pipeline');
    expect(t.controller.mode).toBe('ask');
    const notes = t.controller.items.filter((i) => i.kind === 'notice');
    expect(notes).toHaveLength(2);
    expect(JSON.stringify(notes)).toContain('not trusted');
  });

  it('runs /ask with a question in Ask, in an untrusted folder too', async () => {
    const t = setup({ trusted: false });
    await t.type('/ask explain the router');
    expect(t.inputs).toEqual(['explain the router']);
    expect(t.modes.at(-1)).toBe('ask');
  });
});
