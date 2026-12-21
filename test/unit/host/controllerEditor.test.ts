import { describe, expect, it, vi } from 'vitest';
import { ChatController } from '../../../src/host/controller';

function setup(trusted = true) {
  const asked: string[] = [];
  const modes: string[] = [];
  const chat = new ChatController(
    () => ({
      async run(input) {
        asked.push(input);
      },
      setMode: (mode) => void modes.push(mode),
    }),
    { trusted: () => trusted },
  );
  const sent: { type: string; text?: string }[] = [];
  chat.attach((message) => void sent.push(message));
  const composed = () => sent.filter((m) => m.type === 'compose').map((m) => m.text);
  return { chat, asked, modes, composed };
}

describe('controller: requests from the editor', () => {
  it('waits for the page to be ready before filling the box', () => {
    const { chat, composed } = setup();
    chat.compose('hello');
    expect(composed()).toEqual([]);
    chat.receive({ type: 'ready' });
    expect(composed()).toEqual(['hello']);
    chat.compose('again');
    expect(composed()).toEqual(['hello', 'again']);
  });

  it('keeps the text while the page is gone', () => {
    const { chat, composed } = setup();
    chat.receive({ type: 'ready' });
    chat.pageGone();
    chat.compose('later');
    expect(composed()).toEqual([]);
    chat.receive({ type: 'ready' });
    expect(composed()).toEqual(['later']);
  });

  it('switches to Act and sends when asked to fix', async () => {
    const { chat, asked, modes } = setup();
    chat.setMode('ask');
    expect(chat.ask('fix it')).toBe(true);
    await vi.waitFor(() => expect(asked).toEqual(['fix it']));
    expect(modes.at(-1)).toBe('act');
  });

  it('sends nothing when the folder is not trusted', () => {
    const { chat, asked } = setup(false);
    expect(chat.ask('fix it')).toBe(false);
    expect(asked).toEqual([]);
  });
});
