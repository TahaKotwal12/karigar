// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../webview/src/App';
import type { Bridge } from '../../webview/src/bridge';
import type { ToHost, ToWebview } from '../../webview/src/protocol';
import { needsAct } from '../../webview/src/state/needsAct';

afterEach(cleanup);

function start(mode: 'ask' | 'act', trusted = true) {
  const posted: ToHost[] = [];
  const listeners = new Set<(data: unknown) => void>();
  const bridge: Bridge = {
    post: (message) => {
      if (message.type === 'send' || message.type === 'set_mode') posted.push(message);
    },
    subscribe: (next) => {
      listeners.add(next);
      return () => listeners.delete(next);
    },
    getState: () => undefined,
    setState: () => undefined,
  };
  render(<App bridge={bridge} />);
  const receive = (message: ToWebview) =>
    act(() => listeners.forEach((fn) => fn(message)));
  receive({ type: 'state', items: [], running: false, mode, trusted });
  const box = () => screen.getByRole('textbox', { name: 'Message to Karigar' });
  const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
  const enter = () => fireEvent.keyDown(box(), { key: 'Enter' });
  return { posted, receive, box, type, enter };
}

const button = (name: string) => screen.queryByRole('button', { name });

describe('needsAct', () => {
  it.each([
    'create a file called notes.txt',
    'Please add a total() method',
    'can you fix the bug in a.ts?',
    'delete the old folder',
    'run the tests',
    'ek file banao',
  ])('says yes to a request for a change: %s', (text) => {
    expect(needsAct(text)).toBe(true);
  });

  it.each([
    'what does inventory.ts do?',
    'how do I create a file in Python?',
    'explain the add method',
    'why did the test fail',
    'hello',
  ])('says no to a question: %s', (text) => {
    expect(needsAct(text)).toBe(false);
  });
});

describe('asking for a change in Ask mode', () => {
  it('offers to switch instead of sending when the request needs changes', () => {
    const app = start('ask');

    app.type('create a file');
    app.enter();

    expect(app.posted).toEqual([]);
    expect(button('Switch to Act and send')).toBeTruthy();
    expect(button('Just answer in Ask')).toBeTruthy();
  });

  it('switches first and then sends when the person agrees', () => {
    const app = start('ask');
    app.type('create a file');
    app.enter();

    fireEvent.click(button('Switch to Act and send') as HTMLElement);

    expect(app.posted).toEqual([
      { type: 'set_mode', mode: 'act' },
      { type: 'send', text: 'create a file' },
    ]);
    expect(button('Switch to Act and send')).toBeNull();
    expect(document.activeElement).toBe(app.box());
  });

  it('sends in Ask mode when the person only wants an answer', () => {
    const app = start('ask');
    app.type('create a file');
    app.enter();

    fireEvent.click(button('Just answer in Ask') as HTMLElement);

    expect(app.posted).toEqual([{ type: 'send', text: 'create a file' }]);
  });

  it('drops the offer when the words change', () => {
    const app = start('ask');
    app.type('create a file');
    app.enter();

    app.type('what is a file');

    expect(button('Switch to Act and send')).toBeNull();
  });

  it('sends straight away in Act mode', () => {
    const app = start('act');

    app.type('create a file');
    app.enter();

    expect(app.posted).toEqual([{ type: 'send', text: 'create a file' }]);
  });

  it('does not offer Act in a folder that is not trusted', () => {
    const app = start('ask', false);

    app.type('create a file');
    app.enter();

    expect(app.posted).toEqual([{ type: 'send', text: 'create a file' }]);
  });

  it('leaves a slash command alone, which says its own mode', () => {
    const app = start('ask');

    app.type('/ask file banao');
    app.enter();

    expect(button('Switch to Act and send')).toBeNull();
  });
});

describe('needsAct with quoted code', () => {
  it('reads the request typed under the code', async () => {
    const { needsAct } = await import('../../webview/src/state/needsAct');
    const quoted = 'About `a.ts`, lines 1-2:\n\n```ts\nconst a = 1;\n```\n\n';
    expect(needsAct(quoted + 'fix this')).toBe(true);
    expect(needsAct(quoted + 'what does it do?')).toBe(false);
  });
});
