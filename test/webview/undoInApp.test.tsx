// @vitest-environment jsdom
/** Through the whole panel: the button must come from a real status message. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../webview/src/App';
import type { Bridge } from '../../webview/src/bridge';
import type { ToHost, ToWebview } from '../../webview/src/protocol';

afterEach(cleanup);

function open() {
  const posted: ToHost[] = [];
  const listeners = new Set<(data: unknown) => void>();
  const bridge = {
    post: (m: ToHost) => posted.push(m),
    subscribe: (fn: (data: unknown) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getState: () => undefined,
    setState: () => undefined,
  };
  render(<App bridge={bridge as unknown as Bridge<never>} />);
  const send = (message: ToWebview) => act(() => listeners.forEach((fn) => fn(message)));
  send({ type: 'state', items: [], running: false, mode: 'act', trusted: true });
  return { send, posted };
}

const button = () => screen.queryByRole('button', { name: 'Undo last changes' });

describe('App: undo last changes', () => {
  it('offers it when the extension says there is something to undo', () => {
    const t = open();
    expect(button()).toBeNull();

    t.send({ type: 'status', mode: 'act', trusted: true, canUndo: true });
    fireEvent.click(button() as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, undo' }));

    expect(t.posted.at(-1)).toEqual({ type: 'undo' });
  });

  it('takes it away again when there is nothing left', () => {
    const t = open();
    t.send({ type: 'status', mode: 'act', trusted: true, canUndo: true });

    t.send({ type: 'status', mode: 'act', trusted: true });

    expect(button()).toBeNull();
  });
});
