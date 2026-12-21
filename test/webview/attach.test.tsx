// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
  const sends = () => posted.filter((m) => m.type === 'send');
  return { send, sends, posted: () => posted };
}

const png = (name: string) =>
  new File([new Uint8Array([1, 2, 3])], name, { type: 'image/png' });
const choose = (...files: File[]) =>
  fireEvent.change(screen.getByTestId('picture-input'), { target: { files } });
const box = () => screen.getByLabelText<HTMLTextAreaElement>('Message to Karigar');
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
const chips = () => screen.queryAllByRole('button', { name: /^Remove attachment/ });
const sendButton = () => screen.getByRole('button', { name: 'Send' });

describe('App: attaching pictures', () => {
  it('shows a chosen picture, warns about secrets, and sends it with the words', async () => {
    const t = open();
    expect(screen.getByRole('button', { name: 'Attach files' })).toBeTruthy();
    choose(png('mock.png'));
    await waitFor(() => expect(chips()).toHaveLength(1));
    expect(
      screen.getByText(/cannot hide passwords or keys inside a picture/),
    ).toBeTruthy();

    type('build this');
    fireEvent.click(sendButton());

    expect(t.sends().at(-1)).toEqual({
      type: 'send',
      text: 'build this',
      images: [{ name: 'mock.png', data: 'AQID' }],
    });
    expect(chips()).toHaveLength(0);
  });

  it('takes a picture pasted into the message box', async () => {
    open();
    fireEvent.paste(box(), { clipboardData: { files: [png('image.png')] } });
    await waitFor(() => expect(chips()).toHaveLength(1));
  });

  it('lets copied words paste as words, even with a picture of them', () => {
    open();
    const event = {
      clipboardData: { files: [png('image.png')], getData: () => 'some copied words' },
    };
    expect(fireEvent.paste(box(), event)).toBe(true);
    expect(chips()).toHaveLength(0);
  });

  it('takes a picture dropped on the box', async () => {
    open();
    fireEvent.drop(box(), {
      dataTransfer: { files: [png('dropped.png')], types: ['Files'] },
    });
    await waitFor(() => expect(chips()).toHaveLength(1));
  });

  it('does not send while a picture is still being read', async () => {
    const t = open();
    type('hello');
    choose(png('a.png'));
    expect(screen.getByText('Reading the file…')).toBeTruthy();
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(t.sends()).toHaveLength(0);
    await waitFor(() => expect(chips()).toHaveLength(1));
    expect(screen.getByText('1 attachment ready to send')).toBeTruthy();
  });

  it('puts the cursor in the message box after removing a picture', async () => {
    open();
    choose(png('a.png'));
    await waitFor(() => expect(chips()).toHaveLength(1));
    fireEvent.click(chips()[0] as HTMLElement);
    expect(document.activeElement).toBe(box());
  });

  it('never shows a picture that a reply writes in its words', () => {
    const t = open();
    t.send({
      type: 'item',
      item: {
        kind: 'message',
        id: 'm',
        role: 'assistant',
        text: '![x](data:image/png;base64,AQID) <img src="data:image/png;base64,AQID">',
      },
    });
    expect(document.querySelector('img')).toBeNull();
  });

  it('tells the extension which pictures are waiting, and takes them back', async () => {
    const t = open();
    // Nothing is said on loading: that would wipe what the extension still holds.
    expect(t.posted().some((m) => m.type === 'hold_pictures')).toBe(false);
    t.send({
      type: 'held_pictures',
      images: [{ name: 'kept.png', data: 'AQID', mediaType: 'image/png' }],
    });
    expect(chips()).toHaveLength(1);
    fireEvent.click(chips()[0] as HTMLElement);
    expect(t.posted().at(-1)).toEqual({ type: 'hold_pictures', images: [] });
  });

  it('removes a picture again', async () => {
    const t = open();
    choose(png('a.png'));
    await waitFor(() => expect(chips()).toHaveLength(1));
    fireEvent.click(chips()[0] as HTMLElement);
    type('hello');
    fireEvent.click(sendButton());
    expect(t.sends().at(-1)).toEqual({ type: 'send', text: 'hello' });
  });

  it('says why a picture of another kind is not taken', async () => {
    open();
    choose(new File(['x'], 'moving.gif', { type: 'image/gif' }));
    await waitFor(() =>
      expect(screen.getByText(/Pick a PNG, JPEG or WebP/)).toBeTruthy(),
    );
    expect(chips()).toHaveLength(0);
  });

  it('takes any other file with the same paperclip, and sends it as a file', async () => {
    const { sends } = open();
    expect(screen.getByRole('button', { name: 'Attach files' })).toBeTruthy();
    choose(new File(['hello'], 'notes.docx'), png('shot.png'));
    await waitFor(() => expect(chips()).toHaveLength(2));
    type('sum it up');
    fireEvent.click(sendButton());
    expect(sends()).toEqual([
      {
        type: 'send',
        text: 'sum it up',
        images: [{ name: 'shot.png', data: 'AQID' }],
        files: [{ name: 'notes.docx', data: 'aGVsbG8=' }],
      },
    ]);
  });

  it('does not take an empty picture file', async () => {
    open();
    choose(new File([], 'empty.png', { type: 'image/png' }));
    await waitFor(() => expect(screen.getByText(/could not be read/)).toBeTruthy());
    expect(chips()).toHaveLength(0);
  });

  it('keeps at most four', async () => {
    open();
    choose(...[1, 2, 3, 4, 5].map((n) => png(`${n}.png`)));
    await waitFor(() => expect(chips()).toHaveLength(4));
    expect(screen.getByText(/at most 4 files/)).toBeTruthy();
  });

  it('gives the pictures back when the extension refuses the message', async () => {
    const t = open();
    choose(png('a.png'));
    await waitFor(() => expect(chips()).toHaveLength(1));
    type('hello');
    fireEvent.click(sendButton());
    t.send({ type: 'rejected', text: 'hello' });
    expect(chips()).toHaveLength(1);
    expect(box().value).toBe('hello');
  });
});
