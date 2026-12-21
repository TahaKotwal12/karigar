import { describe, expect, it } from 'vitest';
import { done, say, world, type World } from './loopSetup';

const chat = (extra: World['options'] = {}): World => ({
  options: { chat: true, ...extra },
});

describe('AgentSession in a chat', () => {
  it('ends quietly when the model answers a question in words', async () => {
    const w = world([[say('It keeps a count of stock.')]], chat());

    expect(await w.run('what does it do?')).toMatchObject({ status: 'completed' });
    expect(w.provider.requests).toHaveLength(1);
    expect(w.of('warning')).toEqual([]);
  });

  it('takes a closing offer as the end when it says "let me know"', async () => {
    const w = world([[say('Done. Let me know if you want more.')]], chat());

    expect(await w.run('hi')).toMatchObject({ status: 'completed' });
    expect(w.provider.requests).toHaveLength(1);
  });

  it('nudges in Act mode when the model only says what it will do', async () => {
    const w = world([[say("I'll create the file now.")], done('Created.')], chat());

    expect(await w.run('make a file')).toEqual({
      status: 'completed',
      summary: 'Created.',
    });
    expect(w.provider.requests).toHaveLength(2);
  });

  it('gives up after two nudges when it keeps announcing and never acts', async () => {
    const again = [say('Let me read the file.')];
    const w = world([again, again, again], chat());

    expect(await w.run('read it')).toEqual({ status: 'stopped', reason: 'no_tool' });
    expect(w.provider.requests).toHaveLength(3);
  });

  it('does not nudge in Ask mode, where there is nothing to do but answer', async () => {
    const w = world([[say("I'll explain: it counts.")]], chat({ mode: 'ask' }));

    expect(await w.run('explain')).toMatchObject({ status: 'completed' });
    expect(w.provider.requests).toHaveLength(1);
  });

  it('says what to do when the model sends nothing at all', async () => {
    const w = world([[], [], []], chat());

    expect(await w.run('hello')).toEqual({ status: 'stopped', reason: 'no_tool' });
    expect(w.of('warning').at(-1)?.message).toBe(
      'The model sent an empty reply. Send your message again, or pick another model.',
    );
  });

  it('stays strict outside a chat, so a Pipeline role must finish properly', async () => {
    const answer = [say('It keeps a count.')];
    const w = world([answer, answer, answer]);

    expect(await w.run('go')).toEqual({ status: 'stopped', reason: 'no_tool' });
  });
});
