// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../webview/src/App';
import type { Bridge } from '../../webview/src/bridge';
import type { Item, ToHost, ToWebview } from '../../webview/src/protocol';
import { nameless } from './controls';

afterEach(cleanup);

function start(items: Item[] = []) {
  const posted: ToHost[] = [];
  const listeners = new Set<(data: unknown) => void>();
  const bridge: Bridge = {
    post: (message) => posted.push(message),
    subscribe: (next) => {
      listeners.add(next);
      return () => listeners.delete(next);
    },
    getState: () => undefined,
    setState: (next) => next,
  };
  const view = render(<App bridge={bridge} />);
  const receive = (message: ToWebview) =>
    act(() => listeners.forEach((fn) => fn(message)));
  receive({ type: 'state', items, running: false });
  const input = () =>
    screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message to Karigar' });
  const type = (value: string) => fireEvent.change(input(), { target: { value } });
  const said = () => view.container.querySelector('.announcer')?.textContent ?? '';
  return { ...view, posted, receive, input, type, said };
}

const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => {
  button(name).focus();
  fireEvent.click(button(name));
};

const approval: Item = {
  kind: 'approval',
  id: 'a1',
  what: 'write',
  risk: 'write',
  title: 'Write src/app.ts',
  path: 'src/app.ts',
  diff: '+x',
  editable: 'x',
  sensitive: false,
  status: 'pending',
};

describe('announcements', () => {
  it('has a quiet live region before there is anything to say', () => {
    const app = start();

    const region = app.container.querySelector('.announcer');
    expect(region?.getAttribute('aria-live')).toBe('polite');
    expect(app.said()).toBe('');
  });

  it('says Karigar is working, then reads the finished reply once', () => {
    const app = start();

    app.receive({ type: 'running', running: true });
    expect(app.said()).toBe('Karigar is working.');
    app.receive({
      type: 'item',
      item: { kind: 'message', id: 'm1', role: 'assistant', text: 'It is ' },
    });
    app.receive({ type: 'append', id: 'm1', text: '**fixed**.\n```ts\nx()\n```' });
    // Not read piece by piece while it streams.
    expect(app.said()).toBe('Karigar is working.');
    app.receive({ type: 'running', running: false });

    expect(app.said()).toBe('Karigar replied: It is fixed. (code block)');
  });

  it('cuts a very long reply and says where the rest is', () => {
    const app = start();
    app.receive({ type: 'running', running: true });
    app.receive({
      type: 'item',
      item: { kind: 'message', id: 'm1', role: 'assistant', text: 'word '.repeat(500) },
    });

    app.receive({ type: 'running', running: false });

    expect(app.said().length).toBeLessThan(700);
    expect(app.said()).toMatch(/The rest is in the conversation\.$/);
  });

  it('says when a run ends without a reply', () => {
    const app = start();
    app.receive({ type: 'running', running: true });

    app.receive({ type: 'running', running: false });

    expect(app.said()).toBe('Karigar finished working.');
  });

  it('says that an approval is needed, without moving the cursor there', () => {
    const app = start();
    app.input().focus();

    app.receive({ type: 'item', item: approval });

    expect(app.said()).toBe('Approval needed: Write src/app.ts.');
    expect(document.activeElement).toBe(app.input());
  });

  it('does not read old messages when a saved chat is opened', () => {
    const app = start([{ kind: 'message', id: 'm0', role: 'assistant', text: 'old' }]);

    expect(app.said()).toBe('');
  });
});

describe('keyboard and focus in the chat', () => {
  it('puts the cursor in the reason box, and back on Reject afterwards', () => {
    start([approval]);

    press('Reject');
    const reason = screen.getByRole('textbox', { name: /Reason for rejecting/ });
    expect(document.activeElement).toBe(reason);
    fireEvent.keyDown(reason, { key: 'Escape' });

    expect(document.activeElement).toBe(button('Reject'));
  });

  it('puts the cursor in the edit box, and Escape goes back', () => {
    start([approval]);

    press('Edit then approve');
    const box = screen.getByRole('textbox', { name: /The new text/ });
    expect(document.activeElement).toBe(box);
    fireEvent.keyDown(box, { key: 'Escape' });

    expect(document.activeElement).toBe(button('Edit then approve'));
  });

  it('keeps the cursor on the card after an answer', () => {
    start([approval]);

    press('Approve');

    expect(document.activeElement).toBe(screen.getByRole('group', { name: /Write/ }));
  });

  it('never focuses Approve by itself', () => {
    start([approval]);

    expect(document.activeElement).toBe(document.body);
  });

  it('returns to the message box after Stop', () => {
    const app = start();
    app.receive({ type: 'running', running: true });

    press('Stop');

    expect(document.activeElement).toBe(app.input());
  });

  it('closes the slash menu with Escape, so Enter sends the text', () => {
    const app = start();
    app.receive({
      type: 'slash_commands',
      commands: [{ name: 'help', summary: 'Show help' }],
    });
    app.type('/he');
    expect(screen.queryByRole('listbox')).not.toBeNull();

    fireEvent.keyDown(app.input(), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.keyDown(app.input(), { key: 'Enter' });

    expect(app.posted).toContainEqual({ type: 'send', text: '/he' });
  });

  it('can reach every scrolling box with Tab', () => {
    const app = start([
      { kind: 'message', id: 'm1', role: 'assistant', text: '```\ncode\n```' },
      { kind: 'tool', id: 't1', name: 'read_file', status: 'done', result: 'x' },
      { ...approval, command: 'npm test' } as Item,
    ]);

    expect(screen.getByRole('main', { name: 'Messages' }).tabIndex).toBe(0);
    const boxes = [...app.container.querySelectorAll('pre')];
    expect(boxes).toHaveLength(4);
    expect(boxes.filter((pre) => pre.tabIndex !== 0)).toEqual([]);
  });

  it('asks before deleting with the cursor on Keep, then returns to Delete', () => {
    const app = start();
    press('History');
    app.receive({
      type: 'sessions',
      sessions: [{ id: 's1', title: 'First', updatedAt: 1 }],
    });

    press('Delete chat: First');
    expect(document.activeElement).toBe(button('Keep'));
    press('Keep');
    expect(document.activeElement).toBe(button('Delete chat: First'));

    press('Delete chat: First');
    press('Yes, delete');
    expect(document.activeElement).toBe(
      screen.getByRole('list', { name: 'Saved chats' }),
    );
  });
});

describe('names for screen readers', () => {
  it('gives every control a name', () => {
    const app = start([approval]);

    expect(nameless(app.container)).toEqual([]);
  });

  it('says what the model chip is', () => {
    const app = start();
    app.receive({ type: 'status', model: 'tiny-model' });

    expect(app.container.querySelector('.status-line')?.textContent).toContain(
      'Model: tiny-model',
    );
  });
});
