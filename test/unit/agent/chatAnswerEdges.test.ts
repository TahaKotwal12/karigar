import { describe, expect, it } from 'vitest';
import { promisesAction } from '../../../src/core/agent/guards';
import type { StreamEvent } from '../../../src/core/types';
import { call, say, world } from './loopSetup';

const chat = { options: { chat: true } };
const cut: StreamEvent[] = [
  say('First half of'),
  { type: 'done', stopReason: 'max_tokens' },
];
const last = (w: ReturnType<typeof world>) => w.of('warning').at(-1)?.message;

describe('AgentSession in a chat, edge cases', () => {
  it('says the answer was cut off instead of looking finished', async () => {
    const w = world([cut], { options: { chat: true, mode: 'ask' } });

    expect(await w.run('explain')).toEqual({ status: 'stopped', reason: 'no_tool' });
    expect(last(w)).toBe(
      'The reply was cut off at the length limit of the model. Send "go on" for the rest.',
    );
  });

  it('says a step was described but not taken when it gives up', async () => {
    const again = [say('Let me read the file.')];
    const w = world([again, again, again], chat);

    await w.run('read it');

    expect(last(w)).toBe(
      'The model described a step but did not take it. Send "go on", or pick another model.',
    );
  });

  it('says nothing was saved when code is only printed in Act mode', async () => {
    const w = world([[say('Here it is:\n```js\nconst a = 1;\n```')]], chat);

    expect(await w.run('create a.js')).toMatchObject({ status: 'completed' });
    expect(last(w)).toBe(
      'No files were changed. To save this code, send "save it to a file".',
    );
  });
});

describe('AgentSession in a chat, after only reading', () => {
  it('still says nothing was saved when the new code is only printed', async () => {
    const w = world(
      [[call('read_file', { path: 'a.js' })], [say('```js\nconst a = 2;\n```')]],
      { files: { 'a.js': 'const a = 1;\n' }, options: { chat: true } },
    );

    await w.run('change a to 2');

    expect(last(w)).toBe(
      'No files were changed. To save this code, send "save it to a file".',
    );
  });
});

describe('promisesAction', () => {
  it.each([
    "I'll create the file now.",
    'Let me check.',
    'Now creating the file:',
    "Let me find out why this isn't working.",
    'The file is not there, so I will create it.',
  ])('sees a promise in: %s', (text) => {
    expect(promisesAction(text)).toBe(true);
  });

  it.each([
    "Delete these? Say yes and I'll do it.",
    'If you agree, I will remove them.',
    'I will not run that command.',
    'Let me know what you think.',
    'All the tests are now passing.',
    'The app is now working.',
    'There is now nothing left to do.',
  ])('does not push the model past: %s', (text) => {
    expect(promisesAction(text)).toBe(false);
  });
});
