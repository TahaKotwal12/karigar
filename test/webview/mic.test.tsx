// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../webview/src/App';
import type { Bridge } from '../../webview/src/bridge';
import type { ToHost, ToWebview } from '../../webview/src/protocol';

afterEach(cleanup);

describe('App: the microphone button', () => {
  it('puts the cursor in the box and asks for voice typing', () => {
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
    const state: ToWebview = {
      type: 'state',
      items: [],
      running: false,
      mode: 'act',
      trusted: true,
    };
    act(() => listeners.forEach((fn) => fn(state)));

    fireEvent.click(screen.getByRole('button', { name: 'Speak your message' }));

    expect(document.activeElement).toBe(screen.getByLabelText('Message to Karigar'));
    expect(posted).toContainEqual({ type: 'voice_typing' });
    // A second press would close voice typing again, so it does nothing.
    fireEvent.click(screen.getByRole('button', { name: 'Speak your message' }));
    expect(posted.filter((m) => m.type === 'voice_typing')).toHaveLength(1);
    expect(screen.getByText(/speak when the microphone bar appears/i)).toBeTruthy();
  });
});
