import { describe, expect, it } from 'vitest';
import { parseToHost, parseToWebview } from '../../../webview/src/protocol';
import { applyUpdate, type Item } from '../../../webview/src/state/transcript';

describe('protocol', () => {
  it.each([
    { type: 'ready' },
    { type: 'send', text: 'hi' },
    { type: 'stop' },
    { type: 'new_chat' },
    { type: 'set_mode', mode: 'ask' },
    { type: 'set_mode', mode: 'pipeline' },
    { type: 'suggest_mode', n: 1, text: 'add a login page with tests' },
  ])('accepts %o from the webview', (message) => {
    expect(parseToHost(message)).toEqual(message);
  });

  it.each([
    undefined,
    null,
    'ready',
    [],
    {},
    { type: 'eval', code: '1' },
    { type: 'send' },
    { type: 'send', text: '' },
    { type: 'send', text: 5 },
    { type: 'send', text: 'x'.repeat(100_001) },
    { type: 'stop', extra: true },
    { type: 'set_mode', mode: 'root' },
    { type: 'set_mode' },
    { type: 'suggest_mode', n: 1, text: 'x'.repeat(4001) },
  ])('rejects %#. from the webview', (message) => {
    expect(parseToHost(message)).toBeUndefined();
  });

  it('accepts a mode hint and a status with the mode and trust', () => {
    for (const message of [
      { type: 'mode_hint', n: 2 },
      { type: 'slash_commands', commands: [{ name: 'ask', summary: 'Read-only' }] },
      { type: 'mode_hint', n: 2, reason: 'Big job.' },
      { type: 'status', mode: 'ask', trusted: false },
    ]) {
      expect(parseToWebview(message)).toEqual(message);
    }
    expect(parseToWebview({ type: 'status', mode: 'root' })).toBeUndefined();
    expect(
      parseToWebview({
        type: 'slash_commands',
        commands: [{ name: 'x'.repeat(31), summary: '' }],
      }),
    ).toBeUndefined();
  });

  it('accepts what the host sends', () => {
    const message = {
      type: 'state',
      running: false,
      items: [{ kind: 'message', id: '1', role: 'user', text: 'hi' }],
    };
    expect(parseToWebview(message)).toEqual(message);
  });

  it.each([
    { type: 'append', id: '1' },
    { type: 'notice', id: '1', level: 'fatal', text: 'x' },
    { type: 'state', running: 'yes', items: [] },
    { type: 'state', running: true, items: [{ kind: 'html', id: '1' }] },
  ])('rejects %o from the host', (message) => {
    expect(parseToWebview(message)).toBeUndefined();
  });
});

describe('transcript', () => {
  const message: Item = { kind: 'message', id: 'm', role: 'assistant', text: '' };

  it('adds text to the message it belongs to', () => {
    let items = applyUpdate([], { type: 'item', item: message });
    items = applyUpdate(items, { type: 'append', id: 'm', text: 'He' });
    items = applyUpdate(items, { type: 'append', id: 'm', text: 'llo' });
    expect(items).toEqual([{ ...message, text: 'Hello' }]);
  });

  it('replaces an item with the same id', () => {
    const tool: Item = { kind: 'tool', id: 't', name: 'read_file', status: 'running' };
    let items = applyUpdate([], { type: 'item', item: tool });
    items = applyUpdate(items, { type: 'item', item: { ...tool, status: 'done' } });
    expect(items).toEqual([{ ...tool, status: 'done' }]);
  });
});
