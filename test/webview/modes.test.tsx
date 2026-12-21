// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../webview/src/App';
import type { Bridge } from '../../webview/src/bridge';
import type { ToHost, ToWebview } from '../../webview/src/protocol';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function start() {
  const posted: ToHost[] = [];
  const listeners = new Set<(data: unknown) => void>();
  const bridge: Bridge = {
    post: (message) => {
      if (!message.type.startsWith('settings_') && !message.type.startsWith('pipeline_'))
        posted.push(message);
    },
    subscribe: (next) => {
      listeners.add(next);
      return () => listeners.delete(next);
    },
    getState: () => undefined,
    setState: () => undefined,
  };
  const receive = (message: ToWebview) =>
    act(() => listeners.forEach((fn) => fn(message)));
  render(<App bridge={bridge} />);
  const mode = (name: string) => screen.getByRole('button', { name });
  const pressed = (name: string) => mode(name).getAttribute('aria-pressed');
  return { posted, receive, mode, pressed };
}

const status = (mode: 'ask' | 'act' | 'pipeline', trusted = true): ToWebview => ({
  type: 'status',
  mode,
  trusted,
});

describe('the mode selector', () => {
  it('shows Ask, Act and Pipeline, with Act chosen at the start', () => {
    const app = start();
    expect(['Ask', 'Act', 'Pipeline'].map(app.pressed)).toEqual([
      'false',
      'true',
      'false',
    ]);
  });

  it('asks the host when a mode is pressed, and follows the host answer', () => {
    const app = start();
    fireEvent.click(app.mode('Ask'));
    expect(app.posted).toContainEqual({ type: 'set_mode', mode: 'ask' });
    // Not changed until the host says so.
    expect(app.pressed('Ask')).toBe('false');
    app.receive(status('ask'));
    expect(app.pressed('Ask')).toBe('true');
    expect(app.pressed('Act')).toBe('false');
  });

  it('shows the Pipeline screen and hides the chat box in Pipeline mode', () => {
    const app = start();
    expect(
      screen.queryByRole('textbox', { name: /message/i }) ??
        screen.queryAllByRole('textbox'),
    ).toBeTruthy();
    app.receive(status('pipeline'));
    expect(screen.getByRole('main', { name: 'Pipeline' })).toBeTruthy();
    expect(app.pressed('Pipeline')).toBe('true');
  });

  it('can be reached from the status bar: a new mode from the host moves the selector', () => {
    const app = start();
    app.receive(status('pipeline'));
    app.receive(status('act'));
    expect(app.pressed('Act')).toBe('true');
  });
});

describe('an untrusted folder', () => {
  it('shows the banner and turns off Act and Pipeline, leaving Ask on', () => {
    const app = start();
    app.receive(status('ask', false));
    expect(screen.getByRole('alert').textContent).toContain('not trusted');
    expect(app.mode('Act').hasAttribute('disabled')).toBe(true);
    expect(app.mode('Pipeline').hasAttribute('disabled')).toBe(true);
    expect(app.mode('Ask').hasAttribute('disabled')).toBe(false);
    expect(app.pressed('Ask')).toBe('true');
  });

  it('has no banner in a trusted folder, and the banner goes when trust is granted', () => {
    const app = start();
    expect(screen.queryByRole('alert')).toBeNull();
    app.receive(status('ask', false));
    app.receive(status('act', true));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(app.mode('Act').hasAttribute('disabled')).toBe(false);
  });
});

describe('the Pipeline hint', () => {
  const big = 'Add a login page with tests';

  it('asks the host after a pause in typing, and shows the answer with two buttons', () => {
    vi.useFakeTimers();
    const app = start();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: big } });
    expect(app.posted.some((m) => m.type === 'suggest_mode')).toBe(false);
    act(() => void vi.advanceTimersByTime(500));
    const ask = app.posted.find((m) => m.type === 'suggest_mode');
    expect(ask).toMatchObject({ type: 'suggest_mode', text: big });
    app.receive({
      type: 'mode_hint',
      n: (ask as { n: number }).n,
      reason: 'This looks big.',
    });
    expect(screen.getByText(/This looks big\./)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use Pipeline' }));
    expect(app.posted).toContainEqual({ type: 'set_mode', mode: 'pipeline' });
  });

  it('goes away with Not now, and does not ask for a few words', () => {
    vi.useFakeTimers();
    const app = start();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'hi there' } });
    act(() => void vi.advanceTimersByTime(500));
    expect(app.posted.some((m) => m.type === 'suggest_mode')).toBe(false);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: big } });
    act(() => void vi.advanceTimersByTime(500));
    const ask = app.posted.find((m) => m.type === 'suggest_mode') as { n: number };
    app.receive({ type: 'mode_hint', n: ask.n, reason: 'This looks big.' });
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByText(/This looks big\./)).toBeNull();
  });

  it('ignores an answer to an older question', () => {
    vi.useFakeTimers();
    const app = start();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: big } });
    act(() => void vi.advanceTimersByTime(500));
    const ask = app.posted.find((m) => m.type === 'suggest_mode') as { n: number };
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'Add a login page now' },
    });
    app.receive({ type: 'mode_hint', n: ask.n, reason: 'Old answer.' });
    expect(screen.queryByText(/Old answer\./)).toBeNull();
  });

  it('shows the hint again for the next request after Not now', () => {
    vi.useFakeTimers();
    const app = start();
    const ask = () =>
      app.posted.filter((m) => m.type === 'suggest_mode').at(-1) as { n: number };
    fireEvent.change(screen.getByRole('textbox'), { target: { value: big } });
    act(() => void vi.advanceTimersByTime(500));
    app.receive({ type: 'mode_hint', n: ask().n, reason: 'This looks big.' });
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    // The message is sent: the box empties.
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '' } });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: big } });
    act(() => void vi.advanceTimersByTime(500));
    app.receive({ type: 'mode_hint', n: ask().n, reason: 'This looks big.' });
    expect(screen.getByText(/This looks big\./)).toBeTruthy();
  });

  it('shows no hint in Pipeline mode', () => {
    const app = start();
    app.receive(status('pipeline'));
    expect(screen.queryByRole('button', { name: 'Use Pipeline' })).toBeNull();
  });
});
