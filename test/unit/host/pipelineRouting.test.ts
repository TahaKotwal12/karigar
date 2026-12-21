import { describe, expect, it, vi } from 'vitest';

vi.mock('vscode', () => ({
  Uri: {
    joinPath: (base: unknown, ...parts: string[]) => ({
      base,
      parts,
      toString: () => parts.join('/'),
    }),
  },
}));

import { ChatViewProvider } from '../../../src/host/webviewProvider';

function fakeView() {
  let listener: (data: unknown) => void = () => {};
  let disposed: () => void = () => {};
  const posted: unknown[] = [];
  const view = {
    webview: {
      options: {},
      html: '',
      cspSource: 'csp',
      asWebviewUri: (u: { toString(): string }) => ({ toString: () => u.toString() }),
      onDidReceiveMessage: (fn: (data: unknown) => void) => {
        listener = fn;
        return { dispose: vi.fn() };
      },
      postMessage: async (m: unknown) => void posted.push(m),
    },
    visible: true,
    onDidDispose: (fn: () => void) => void (disposed = fn),
  };
  return { view, send: (d: unknown) => listener(d), dispose: () => disposed(), posted };
}

describe('ChatViewProvider: pipeline messages', () => {
  it('hands every message to the pipeline controller as well as the chat, and detaches on close', () => {
    const chat = { attach: vi.fn(() => vi.fn()), receive: vi.fn() };
    const detach = vi.fn();
    let post: (m: unknown) => void = () => {};
    const pipeline = {
      attach: vi.fn((fn: (m: unknown) => void) => {
        post = fn;
        return detach;
      }),
      receive: vi.fn(),
    };
    const provider = new ChatViewProvider(
      {} as never,
      chat as never,
      undefined,
      pipeline as never,
    );
    const f = fakeView();
    provider.resolveWebviewView(f.view as never);

    f.send({ type: 'pipeline_stop' });
    f.send({ type: 'send', text: 'hi' });
    expect(
      pipeline.receive.mock.calls.map((c) => (c[0] as { type: string }).type),
    ).toEqual(['pipeline_stop', 'send']);
    expect(chat.receive).toHaveBeenCalledTimes(2);

    post({ type: 'pipeline_notice', level: 'info', text: 't' });
    expect(f.posted).toContainEqual({
      type: 'pipeline_notice',
      level: 'info',
      text: 't',
    });

    f.dispose();
    expect(detach).toHaveBeenCalledTimes(1);
  });
});
