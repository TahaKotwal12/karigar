import { describe, expect, it, vi } from 'vitest';
import {
  SlashRegistry,
  createSlashRegistry,
  parseSlash,
  type SlashContext,
} from '../../../src/core/slash';

function context(over: Partial<SlashContext> = {}) {
  const calls: string[] = [];
  const ctx: SlashContext = {
    setMode: (mode) => (calls.push(`mode:${mode}`), true),
    newChat: () => void calls.push('new'),
    stop: () => void calls.push('stop'),
    cost: () => '1,200 tokens · $0.0100',
    rules: async () => 'Rules from KARIGAR.md: be kind.',
    model: () => 'demo-model',
    ...over,
  };
  return { ctx, calls };
}

describe('slash parsing', () => {
  it.each([
    ['/ask', 'ask', ''],
    ['/ASK', 'ask', ''],
    ['  /help  ', 'help', ''],
    ['/ask why is this slow?', 'ask', 'why is this slow?'],
    ['/act    fix   the bug', 'act', 'fix   the bug'],
    ['/act line one\nline two', 'act', 'line one\nline two'],
    ['/my-command x', 'my-command', 'x'],
  ])('reads %j as the command %s with %j', (text, name, args) => {
    expect(parseSlash(text)).toEqual({ name, args });
  });

  it.each([
    '',
    '/',
    'ask',
    'please /ask',
    '/etc/hosts',
    '/usr/bin/node --version',
    '/Users/me/project',
    '//ask',
    '/ask/now',
    '/1abc',
    '/a.b',
    '/' + 'x'.repeat(31),
  ])('does not take %j for a command', (text) => {
    expect(parseSlash(text)).toBeUndefined();
  });
});

describe('the built-in commands', () => {
  const registry = createSlashRegistry();
  const run = (text: string, over: Partial<SlashContext> = {}) => {
    const { ctx, calls } = context(over);
    return registry.execute(text, ctx).then((outcome) => ({ outcome, calls }));
  };

  it('has the ten commands of the spec, in order', () => {
    expect(registry.list().map((c) => c.name)).toEqual([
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
    for (const command of registry.list())
      expect(command.summary.length).toBeGreaterThan(5);
  });

  it.each(['ask', 'act', 'pipeline'])('/%s switches the mode', async (mode) => {
    const { outcome, calls } = await run(`/${mode}`);
    expect(calls).toEqual([`mode:${mode}`]);
    expect(outcome).toMatchObject({ handled: true });
    expect('reply' in outcome && outcome.reply).toContain('mode');
  });

  it('/ask with words sends them on as a message; /pipeline does not', async () => {
    const ask = await run('/ask what does parse do?');
    expect(ask.outcome).toMatchObject({ handled: true, send: 'what does parse do?' });
    const pipeline = await run('/pipeline add a login page');
    expect('send' in pipeline.outcome && pipeline.outcome.send).toBeFalsy();
    expect('reply' in pipeline.outcome && pipeline.outcome.reply).toContain('not used');
  });

  it('says nothing and sends nothing when the app refuses the mode', async () => {
    const { outcome } = await run('/act fix it', { setMode: () => false });
    expect(outcome).toEqual({ handled: true, refused: true });
  });

  it('/new starts a new chat and /stop stops', async () => {
    expect((await run('/new')).calls).toEqual(['new']);
    const stop = await run('/stop');
    expect(stop.calls).toEqual(['stop']);
    expect(stop.outcome).toMatchObject({ reply: 'Stopped.' });
  });

  it('/restore opens the Pipeline view and explains where Restore is', async () => {
    const { outcome, calls } = await run('/restore');
    expect(calls).toEqual(['mode:pipeline']);
    expect('reply' in outcome && outcome.reply).toContain('Restore');
    // The heading the Pipeline view really has (webview/src/pipeline/Checkpoints.tsx).
    expect('reply' in outcome && outcome.reply).toContain('"Go back"');
    expect(await run('/restore', { setMode: () => false })).toMatchObject({
      outcome: { handled: true, refused: true },
    });
  });

  it('/cost, /rules and /model say what the app tells them', async () => {
    expect(await run('/cost')).toMatchObject({
      outcome: { reply: '1,200 tokens · $0.0100' },
    });
    expect(await run('/rules')).toMatchObject({
      outcome: { reply: 'Rules from KARIGAR.md: be kind.' },
    });
    const named = await run('/model');
    expect('reply' in named.outcome && named.outcome.reply).toContain('demo-model');
    const none = await run('/model', { model: () => undefined });
    expect('reply' in none.outcome && none.outcome.reply).toContain('No model is set up');
  });

  it('/help lists every command, with its summary', async () => {
    const { outcome } = await run('/help');
    const reply = 'reply' in outcome ? (outcome.reply ?? '') : '';
    for (const command of registry.list()) {
      expect(reply).toContain(`/${command.name}`);
      expect(reply).toContain(command.summary);
    }
  });

  it('answers an unknown command with a hint, and does not send it on', async () => {
    const { outcome } = await run('/nope now');
    expect(outcome).toMatchObject({ handled: true, unknown: true });
    expect('reply' in outcome && outcome.reply).toContain('/help');
  });

  it('leaves a path or ordinary text alone', async () => {
    expect((await run('/etc/hosts')).outcome).toEqual({ handled: false });
    expect((await run('explain this')).outcome).toEqual({ handled: false });
  });

  it('turns a command that throws into a plain message', async () => {
    const { outcome } = await run('/rules', {
      rules: async () => {
        throw new Error('boom: secret path C:/x');
      },
    });
    expect(outcome).toEqual({
      handled: true,
      reply: '/rules did not work. Try it again.',
    });
  });
});

describe('adding a command', () => {
  it('works by registering one object, and /help shows it', async () => {
    const registry = createSlashRegistry();
    const run = vi.fn(() => ({ reply: 'pong' }));
    registry.register({ name: 'ping', summary: 'Says pong', run });
    const { ctx } = context();
    expect(await registry.execute('/PING 1 2', ctx)).toEqual({
      handled: true,
      reply: 'pong',
    });
    expect(run).toHaveBeenCalledWith('1 2', ctx, registry);
    const help = await registry.execute('/help', ctx);
    expect('reply' in help && help.reply).toContain('/ping');
  });

  it('refuses a clashing name and a bad name', () => {
    const registry = new SlashRegistry().register({
      name: 'a',
      summary: 'x',
      run: () => ({}),
    });
    expect(() => registry.register({ name: 'a', summary: 'y', run: () => ({}) })).toThrow(
      /already exists/,
    );
    for (const name of ['', 'Bad', '1x', 'has space', 'a/b']) {
      expect(() => registry.register({ name, summary: 'z', run: () => ({}) })).toThrow();
    }
  });
});
