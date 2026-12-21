// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../webview/src/App';
import type { Bridge } from '../../webview/src/bridge';
import type { ToWebview } from '../../webview/src/protocol';

afterEach(cleanup);

function start() {
  const listeners = new Set<(data: unknown) => void>();
  const bridge: Bridge = {
    post: () => undefined,
    subscribe: (next) => {
      listeners.add(next);
      return () => listeners.delete(next);
    },
    getState: () => undefined,
    setState: () => undefined,
  };
  const view = render(<App bridge={bridge} />);
  const receive = (message: ToWebview) =>
    act(() => listeners.forEach((fn) => fn(message)));
  const part = (selector: string) => view.container.querySelector(selector);
  receive({ type: 'state', items: [], running: false, mode: 'act' });
  return { receive, part };
}

const button = (name: string) => screen.getByRole('button', { name });
const box = () => screen.queryByRole('textbox', { name: 'Message to Karigar' });

describe('the panel layout', () => {
  it('shows History, New chat, Plug-ins and Settings as named icons', () => {
    const app = start();

    for (const name of ['History', 'New chat', 'Plug-ins', 'Settings']) {
      const icon = button(name);
      expect(app.part('header')?.contains(icon)).toBe(true);
      expect(icon.textContent).toBe('');
      expect(icon.getAttribute('title')).toBe(name);
      expect(icon.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('puts the mode switch and Send together under the message box', () => {
    const app = start();
    const composer = app.part('footer .composer');

    expect(composer?.contains(box())).toBe(true);
    expect(composer?.contains(button('Pipeline'))).toBe(true);
    expect(composer?.contains(button('Send'))).toBe(true);
  });

  it('keeps the same mode switch, without the message box, in Pipeline mode', () => {
    const app = start();
    const before = button('Pipeline');
    before.focus();

    app.receive({ type: 'status', mode: 'pipeline' });

    expect(button('Pipeline')).toBe(before);
    expect(document.activeElement).toBe(before);
    expect(box()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
  });

  it('shows the model below the box and the use at the top', () => {
    const app = start();

    app.receive({
      type: 'status',
      model: 'tiny-model',
      usage: { tokens: 20_500, estimated: false },
    });

    expect(app.part('footer .status-line')?.textContent).toContain('Model: tiny-model');
    expect(app.part('.usage-bar')?.textContent).toContain('20,500 tokens');
  });

  it('shows how full the context window is when both numbers are known', () => {
    const app = start();

    app.receive({ type: 'status', context: { used: 12_000, limit: 128_000 } });

    const bar = screen.getByRole('progressbar', { name: 'Context window used' });
    expect(bar.getAttribute('value')).toBe('12000');
    expect(bar.getAttribute('max')).toBe('128000');
    expect(app.part('.usage-bar')?.textContent).toContain('12k of 128k (9%)');
  });

  it('warns in words when the context window is nearly full', () => {
    const app = start();

    app.receive({ type: 'status', context: { used: 27_000, limit: 32_000 } });

    expect(app.part('.usage-bar')?.textContent).toContain('nearly full');
  });

  it('says zero tokens before anything was sent', () => {
    const app = start();

    expect(app.part('.usage-bar')?.textContent).toContain('0 tokens');
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('keeps the automatic-approval warning at the top where it is seen', () => {
    const app = start();

    app.receive({ type: 'status', auto: ['file changes'] });

    expect(app.part('header')?.textContent).toContain('Auto-approve ON: file changes');
  });

  it('names the writer above each message, so the two are told apart', () => {
    const app = start();

    for (const [id, role] of [
      ['1', 'user'],
      ['2', 'assistant'],
    ] as const)
      app.receive({ type: 'item', item: { kind: 'message', id, role, text: 'hi' } });

    for (const [role, name] of [
      ['user', 'You'],
      ['assistant', 'Karigar'],
    ]) {
      const who = app.part(`.message.${role} .who`);
      expect(who?.textContent).toBe(name);
      expect(who?.classList.contains('sr-only')).toBe(false);
    }
  });

  it('is walked with Tab from the top bar to Send in the documented order', () => {
    const app = start();
    app.receive({ type: 'status', model: 'tiny-model' });
    const controls = [
      button('New chat'),
      button('History'),
      button('Plug-ins'),
      button('Settings'),
      screen.getByRole('main', { name: 'Messages' }),
      box() as HTMLElement,
      button('Ask'),
      button('Pipeline'),
      button('Send'),
    ];

    for (const [i, control] of controls.slice(1).entries())
      expect(
        controls[i]!.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
  });

  it('hides the chat meter in Pipeline mode, which has its own totals', () => {
    const app = start();

    app.receive({ type: 'status', mode: 'pipeline' });

    expect(app.part('.usage-bar')).toBeNull();
  });

  it('says so when the size of the window is only assumed', () => {
    const app = start();

    app.receive({
      type: 'status',
      context: { used: 1000, limit: 32_000, assumed: true },
    });

    expect(app.part('.usage-bar')?.textContent).toContain('(size assumed)');
  });
});
