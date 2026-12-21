// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../webview/src/App';
import type { Bridge } from '../../webview/src/bridge';
import type { Item, ToHost, ToWebview } from '../../webview/src/protocol';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function start() {
  const posted: ToHost[] = [];
  // Like the real bridge: every part of the screen can listen.
  const listeners = new Set<(data: unknown) => void>();
  const listener = (data: unknown) => listeners.forEach((fn) => fn(data));
  const bridge: Bridge = {
    post: (message) => posted.push(message),
    subscribe: (next) => {
      listeners.add(next);
      return () => listeners.delete(next);
    },
    getState: () => undefined,
    setState: (next) => next,
  };
  const receive = (message: ToWebview) => act(() => listener(message));
  const view = render(<App bridge={bridge} />);
  // The host sends the (empty) chat when the view is ready.
  receive({ type: 'state', items: [], running: false });
  const input = () => screen.getByRole<HTMLTextAreaElement>('textbox');
  const type = (value: string) => fireEvent.change(input(), { target: { value } });
  const later = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
  const searches = () => posted.filter((m) => m.type === 'search_files');
  return { ...view, posted, receive, input, type, later, searches };
}

const message = (id: string, role: 'user' | 'assistant' = 'assistant'): Item => ({
  kind: 'message',
  id,
  role,
  text: `text ${id}`,
});

describe('@file menu', () => {
  it('asks the host after a short pause, and shows that it is searching', () => {
    const app = start();

    app.type('look at @ap');
    expect(screen.getByRole('status').textContent).toContain('Searching files');
    expect(app.searches()).toEqual([]);
    app.later(150);

    expect(app.searches()).toEqual([{ type: 'search_files', n: 1, query: 'ap' }]);
  });

  it('asks only once for fast typing', () => {
    const app = start();

    app.type('@a');
    app.later(50);
    app.type('@ap');
    app.later(50);
    app.type('@app');
    app.later(150);

    expect(app.searches()).toEqual([{ type: 'search_files', n: 1, query: 'app' }]);
  });

  it('lists the names, and Down then Enter puts the chosen one in the text', () => {
    const app = start();
    app.type('see @ap');
    app.later(150);
    app.receive({ type: 'files', n: 1, files: ['src/app.ts', 'docs/approach.md'] });

    const options = screen.getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['src/app.ts', 'docs/approach.md']);
    expect(app.input().getAttribute('aria-activedescendant')).toBe(options[0]?.id);
    fireEvent.keyDown(app.input(), { key: 'ArrowDown' });
    expect(screen.getByRole('option', { selected: true }).textContent).toBe(
      'docs/approach.md',
    );
    fireEvent.keyDown(app.input(), { key: 'Enter' });

    expect(app.input().value).toBe('see @docs/approach.md ');
    expect(app.posted.some((m) => m.type === 'send')).toBe(false);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('picks with the mouse or Tab, and quotes a name with spaces', () => {
    const app = start();
    app.type('@my');
    app.later(150);
    app.receive({ type: 'files', n: 1, files: ['my notes.md'] });

    fireEvent.mouseDown(screen.getByRole('option'));

    expect(app.input().value).toBe('@"my notes.md" ');

    app.type('@x');
    app.later(150);
    app.receive({ type: 'files', n: 2, files: ['x.ts'] });
    fireEvent.keyDown(app.input(), { key: 'Tab' });
    expect(app.input().value).toBe('@x.ts ');
  });

  it('closes on Escape and stays closed until the user types on', () => {
    const app = start();
    app.type('@ap');
    app.later(150);
    app.receive({ type: 'files', n: 1, files: ['a.ts'] });

    fireEvent.keyDown(app.input(), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();

    app.type('@app');
    app.later(150);
    app.receive({ type: 'files', n: 2, files: ['app.ts'] });
    expect(screen.getByRole('listbox')).toBeTruthy();
  });

  it('shows when nothing matches and when the search failed', () => {
    const app = start();
    app.type('@zz');
    app.later(150);
    app.receive({ type: 'files', n: 1, files: [] });
    expect(screen.getByRole('status').textContent).toContain('No matching files');

    app.type('@zzz');
    app.later(150);
    app.receive({ type: 'files', n: 2, files: [], failed: true });
    expect(screen.getByRole('alert').textContent).toContain('Could not search');
  });

  it('ignores an old answer that arrives after a newer question', () => {
    const app = start();
    app.type('@a');
    app.later(150);
    app.type('@ab');
    app.later(150);

    app.receive({ type: 'files', n: 1, files: ['old.ts'] });
    expect(screen.queryByText('old.ts')).toBeNull();
    app.receive({ type: 'files', n: 2, files: ['abc.ts'] });
    expect(screen.getByText('abc.ts')).toBeTruthy();
  });

  it('does not open for an email address, and Enter sends when no name is chosen', () => {
    const app = start();
    app.type('mail me@example.com');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();

    app.type('what is @zz');
    app.later(150);
    app.receive({ type: 'files', n: 1, files: [] });
    fireEvent.keyDown(app.input(), { key: 'Enter' });
    expect(app.posted.at(-1)).toEqual({ type: 'send', text: 'what is @zz' });
  });
});

describe('slash menu', () => {
  const commands = [
    { name: 'ask', summary: 'Read-only mode' },
    { name: 'act', summary: 'Let Karigar make changes' },
    { name: 'help', summary: 'List the commands' },
  ];
  const withCommands = () => {
    const app = start();
    app.receive({ type: 'slash_commands', commands });
    return app;
  };

  it('lists the commands the host sent, with their summaries', () => {
    const app = withCommands();

    app.type('/');

    const menu = screen.getByRole('listbox', { name: 'Slash commands' });
    expect(menu.textContent).toContain('/ask');
    expect(menu.textContent).toContain('List the commands');
    expect(screen.getAllByRole('option')).toHaveLength(3);
  });

  it('narrows as you type, and says when nothing fits', () => {
    const app = withCommands();

    app.type('/a');
    expect(screen.getAllByRole('option')).toHaveLength(2);
    app.type('/zzz');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByRole('status').textContent).toContain('No such command');
  });

  it('completes the chosen command with Enter or Tab, with the arrow keys, and does not send', () => {
    const app = withCommands();

    app.type('/a');
    fireEvent.keyDown(app.input(), { key: 'ArrowDown' });
    fireEvent.keyDown(app.input(), { key: 'Enter' });

    expect(app.input().value).toBe('/act ');
    expect(app.posted.some((m) => m.type === 'send')).toBe(false);
    app.type('/h');
    fireEvent.keyDown(app.input(), { key: 'Tab' });
    expect(app.input().value).toBe('/help ');
  });

  it('completes with a mouse click', () => {
    const app = withCommands();

    app.type('/');
    fireEvent.mouseDown(screen.getByRole('option', { name: /\/ask/ }));

    expect(app.input().value).toBe('/ask ');
  });

  it('sends a command that is already typed in full when Enter is pressed', () => {
    const app = withCommands();

    app.type('/help');
    fireEvent.keyDown(app.input(), { key: 'Enter' });

    expect(app.posted.at(-1)).toEqual({ type: 'send', text: '/help' });
  });

  it('shows no menu in the middle of a sentence or after a space', () => {
    const app = withCommands();

    app.type('use a/b or /ask');
    expect(screen.queryByRole('listbox')).toBeNull();
    app.type('/ask why');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('shows a new command by itself, with no change to the screen code', () => {
    const app = withCommands();
    app.receive({
      type: 'slash_commands',
      commands: [...commands, { name: 'ping', summary: 'Says pong' }],
    });

    app.type('/pi');

    expect(screen.getByRole('option').textContent).toContain('Says pong');
  });
});

describe('history', () => {
  const chats = [
    { id: 'S1', title: 'Fix the login bug', updatedAt: Date.UTC(2026, 0, 2, 3, 4) },
    { id: 'S2', title: 'Write tests', updatedAt: Date.UTC(2026, 0, 1) },
  ];

  it('loads the list when opened, with a loading state first', () => {
    const app = start();

    fireEvent.click(screen.getByRole('button', { name: 'History' }));

    expect(app.posted.at(-1)).toEqual({ type: 'history' });
    expect(screen.getByRole('status').textContent).toContain('Loading saved chats');
    app.receive({ type: 'sessions', sessions: chats });
    expect(screen.getByRole('list', { name: 'Saved chats' }).textContent).toContain(
      'Fix the login bug',
    );
  });

  it('opens a chat, and closes the list when the chat arrives', () => {
    const app = start();
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    app.receive({ type: 'sessions', sessions: chats });

    fireEvent.click(screen.getByRole('button', { name: 'Open chat: Write tests' }));
    expect(app.posted.at(-1)).toEqual({ type: 'open_session', id: 'S2' });
    app.receive({ type: 'state', items: [message('m1')], running: false });

    expect(screen.queryByRole('list', { name: 'Saved chats' })).toBeNull();
    expect(screen.getByText('text m1')).toBeTruthy();
  });

  it('asks before deleting, and can be told to keep the chat', () => {
    const app = start();
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    app.receive({ type: 'sessions', sessions: chats });

    fireEvent.click(screen.getByRole('button', { name: 'Delete chat: Write tests' }));
    expect(app.posted.some((m) => m.type === 'delete_session')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('button', { name: 'Yes, delete' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Delete chat: Write tests' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete' }));
    expect(app.posted.at(-1)).toEqual({ type: 'delete_session', id: 'S2' });
  });

  it('shows empty and error states, and can try again', () => {
    const app = start();
    fireEvent.click(screen.getByRole('button', { name: 'History' }));

    app.receive({ type: 'sessions', sessions: [] });
    expect(screen.getByText(/No saved chats yet/)).toBeTruthy();

    app.receive({ type: 'sessions', sessions: [], failed: true });
    expect(screen.getByRole('alert').textContent).toContain('Could not load');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(app.posted.at(-1)).toEqual({ type: 'history' });
  });

  it('toggles back to the chat', () => {
    const app = start();
    app.receive({ type: 'state', items: [message('m1')], running: false });
    const button = screen.getByRole('button', { name: 'History' });

    fireEvent.click(button);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(button);

    expect(screen.getByText('text m1')).toBeTruthy();
  });
});

describe('long chats', () => {
  it('draws the newest 100 and loads more on request', () => {
    const app = start();
    const items = Array.from({ length: 250 }, (_, i) => message(`m${i}`));

    app.receive({ type: 'state', items, running: false });

    expect(screen.getAllByRole('listitem')).toHaveLength(100);
    expect(screen.queryByText('text m149')).toBeNull();
    expect(screen.getByText('text m249')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: /Show earlier messages \(150 more\)/ }),
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(200);
    fireEvent.click(
      screen.getByRole('button', { name: /Show earlier messages \(50 more\)/ }),
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(250);
    expect(screen.queryByRole('button', { name: /Show earlier/ })).toBeNull();
  });
});

describe('scrolling', () => {
  /** jsdom does not lay anything out, so the sizes are told to it. */
  function scroller(app: ReturnType<typeof start>) {
    const main = app.container.querySelector('main') as HTMLElement;
    let top = 0;
    Object.defineProperties(main, {
      scrollTop: {
        get: () => top,
        set: (value: number) => (top = value),
        configurable: true,
      },
      scrollHeight: { value: 1000, configurable: true },
      clientHeight: { value: 200, configurable: true },
    });
    return {
      main,
      top: () => top,
      scrollTo(value: number) {
        top = value;
        fireEvent.scroll(main);
      },
    };
  }

  it('follows new messages while the reader is at the bottom', () => {
    const app = start();
    app.receive({ type: 'state', items: [message('a')], running: false });
    const view = scroller(app);

    app.receive({ type: 'item', item: message('b') });

    expect(view.top()).toBe(1000);
    expect(screen.queryByRole('button', { name: /New messages/ })).toBeNull();
  });

  it('stays where the reader is after they scroll up, and offers a way back', () => {
    const app = start();
    app.receive({ type: 'state', items: [message('a')], running: false });
    const view = scroller(app);
    view.scrollTo(100);

    app.receive({ type: 'append', id: 'a', text: ' more words' });
    app.receive({ type: 'item', item: message('b') });

    expect(view.top()).toBe(100);
    fireEvent.click(screen.getByRole('button', { name: /New messages/ }));
    expect(view.top()).toBe(1000);
    expect(screen.queryByRole('button', { name: /New messages/ })).toBeNull();
  });

  it('follows again once the reader scrolls back to the bottom', () => {
    const app = start();
    app.receive({ type: 'state', items: [message('a')], running: false });
    const view = scroller(app);
    view.scrollTo(100);
    app.receive({ type: 'item', item: message('b') });
    expect(screen.getByRole('button', { name: /New messages/ })).toBeTruthy();

    view.scrollTo(790);
    expect(screen.queryByRole('button', { name: /New messages/ })).toBeNull();
    app.receive({ type: 'item', item: message('c') });

    expect(view.top()).toBe(1000);
  });

  it('jumps down when the reader sends a message', () => {
    const app = start();
    app.receive({ type: 'state', items: [message('a')], running: false });
    const view = scroller(app);
    view.scrollTo(100);

    app.receive({ type: 'item', item: message('mine', 'user') });

    expect(view.top()).toBe(1000);
  });
});

describe('review fixes', () => {
  it('does not offer a name that answers an older question', () => {
    const app = start();
    app.type('@ap');
    app.later(150);
    app.receive({ type: 'files', n: 1, files: ['a.ts'] });

    app.type('@apx');
    // No new answer yet: the old list must not be pickable.
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByRole('status').textContent).toContain('Searching');
    fireEvent.keyDown(app.input(), { key: 'Tab' });

    expect(app.input().value).toBe('@apx');
  });

  it('never asks with a question the host would refuse', () => {
    const app = start();

    app.type(`@${'a'.repeat(300)}`);
    app.later(150);

    const [asked] = app.searches();
    expect(asked?.type === 'search_files' && asked.query.length).toBe(200);
  });

  it('does not say there are new messages for a status or search update', () => {
    const app = start();
    app.receive({ type: 'state', items: [message('a')], running: false });
    const main = app.container.querySelector('main') as HTMLElement;
    let top = 0;
    Object.defineProperties(main, {
      scrollTop: { get: () => top, set: (v: number) => (top = v), configurable: true },
      scrollHeight: { value: 1000, configurable: true },
      clientHeight: { value: 200, configurable: true },
    });
    top = 100;
    fireEvent.scroll(main);

    app.receive({ type: 'status', model: 'm' });
    app.receive({ type: 'running', running: true });
    app.receive({ type: 'files', n: 0, files: [] });

    expect(screen.queryByRole('button', { name: /New messages/ })).toBeNull();
  });

  it('shows the list notes, and cannot open a chat while a run is going', () => {
    const app = start();
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    app.receive({
      type: 'sessions',
      sessions: [{ id: 'S1', title: 'One', updatedAt: 1 }],
      note: 'That chat could not be opened.',
    });
    expect(screen.getByRole('alert').textContent).toContain('could not be opened');

    app.receive({ type: 'running', running: true });

    const open = screen.getByRole('button', {
      name: 'Open chat: One',
    }) as HTMLButtonElement;
    expect(open.disabled).toBe(true);
    expect(screen.getByText(/Stop it before opening/)).toBeTruthy();
  });

  it('keeps the list on screen when the host asks it to, and closes it otherwise', () => {
    const app = start();
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    app.receive({ type: 'sessions', sessions: [], note: undefined });

    app.receive({ type: 'state', items: [], running: false, keepList: true });
    expect(screen.getByText(/No saved chats yet/)).toBeTruthy();

    app.receive({ type: 'state', items: [], running: false });
    expect(screen.queryByText(/No saved chats yet/)).toBeNull();
  });

  it('starts a new chat with the usual 100 items, not the earlier longer window', () => {
    const app = start();
    const many = (count: number) =>
      Array.from({ length: count }, (_, i) => message(`m${i}`));
    app.receive({ type: 'state', items: many(250), running: false });
    fireEvent.click(screen.getByRole('button', { name: /Show earlier/ }));
    expect(screen.getAllByRole('listitem')).toHaveLength(200);

    app.receive({ type: 'state', items: many(3), running: false });
    app.receive({ type: 'state', items: many(250), running: false });

    expect(screen.getAllByRole('listitem')).toHaveLength(100);
  });

  it('says so, in a status, when no slash command fits', () => {
    const app = start();

    app.type('/zzz');

    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('No such command');
  });
});
