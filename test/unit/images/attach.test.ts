import { describe, expect, it, vi } from 'vitest';
import {
  ContentBlockedError,
  NetworkError,
  ProviderError,
} from '../../../src/core/errors';
import { imageBlock, savedPictureNote } from '../../../src/core/images';
import type { Message } from '../../../src/core/types';
import { ChatController, type Agent } from '../../../src/host/controller';
import { parseToHost, type ToWebview } from '../../../webview/src/protocol';
import { done, say, world } from '../agent/loopSetup';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
const picture = (name: string) => imageBlock(PNG, name);
const pictures = (messages: readonly Message[]) =>
  messages.flatMap((m) => m.content).filter((b) => b.type === 'image');
const go = () => new AbortController().signal;

describe('a chat message with pictures', () => {
  it('sends them with the words and names them in the chat', async () => {
    const w = world([done()]);
    await w.session.run('build this', go(), [picture('a.png')]);

    expect(pictures(w.provider.requests[0]?.messages ?? [])).toHaveLength(1);
    const shown = w
      .of('text_delta')
      .map((e) => e.text)
      .join('');
    expect(shown).toContain('build this\n\n📎 a.png');
  });

  it('keeps only the newest eight pictures in a request', async () => {
    const w = world([done(), done(), done()]);
    for (const turn of [0, 1, 2]) {
      const four = [1, 2, 3, 4].map((n) => picture(`${turn}-${n}.png`));
      await w.session.run('more', go(), four);
    }
    const sent = pictures(w.provider.requests.at(-1)?.messages ?? []);
    expect(sent.map((p) => (p as { name: string }).name)[0]).toBe('1-1.png');
    expect(sent).toHaveLength(8);
  });

  it('leaves pictures out and says why when the model refuses them', async () => {
    const refused = new ProviderError(400, 'no images', (t) => t);
    const w = world([[{ type: 'error', error: refused }], [say('ok'), ...done()]]);

    await w.session.run('look', go(), [picture('a.png')]);
    const said = w.of('error').at(-1)?.userMessage;
    // The real reason stays: it may be something else entirely.
    expect(said).toContain('status 400');
    expect(said).toContain('cannot see pictures');

    await w.session.run('never mind', go());
    expect(pictures(w.provider.requests.at(-1)?.messages ?? [])).toEqual([]);
  });

  const hide = (t: string) => t;
  it.each([
    ['too large (413)', new ProviderError(413, '', hide)],
    ['a server error', new ProviderError(500, 'no image input', hide)],
    ['blocked', new ContentBlockedError('SAFETY')],
  ])('does not stay stuck when a new picture is %s', async (_what, error) => {
    const turn = [{ type: 'error' as const, error }];
    // A server error is tried again before giving up.
    const w = world([turn, turn, turn, turn, turn]);
    await w.session.run('look', go(), [picture('a.png')]);
    expect(pictures(w.session.messages)).toEqual([]);
  });

  it('keeps an accepted picture through a later, unrelated error', async () => {
    const refused = new ProviderError(400, 'bad setting', hide);
    const w = world([done(), [{ type: 'error', error: refused }]]);
    await w.session.run('look', go(), [picture('a.png')]);
    await w.session.run('again', go());
    expect(pictures(w.session.messages)).toHaveLength(1);
    expect(w.of('error').at(-1)?.userMessage).not.toContain('picture');
  });

  it('keeps a picture when the connection failed', async () => {
    const turn = [{ type: 'error' as const, error: new NetworkError() }];
    const w = world([turn, turn, turn, turn, turn]);
    await w.session.run('look', go(), [picture('a.png')]);
    expect(pictures(w.session.messages)).toHaveLength(1);
  }, 60_000);

  it('drops signed thinking when a resumed chat had a picture', () => {
    const messages: Message[] = [
      { role: 'user', content: [{ type: 'text', text: savedPictureNote('a.png') }] },
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'hm', providerData: { signature: 's' } },
          { type: 'text', text: 'done' },
        ],
      },
    ];
    const w = world([], {
      options: { resume: { messages, waiting: false, sensitiveWritten: false } as never },
    });
    expect(w.session.messages[1]?.content.map((b) => b.type)).toEqual(['text']);
  });
});

describe('the extension and pictures', () => {
  const setup = () => {
    const run = vi.fn<Agent['run']>(async () => {});
    const sent: ToWebview[] = [];
    const controller = new ChatController(() => ({ run }));
    controller.attach((m) => sent.push(m));
    return { controller, run, sent };
  };
  const data = Buffer.from(PNG).toString('base64');

  it('checks the picture and hands it to the agent', async () => {
    const { controller, run } = setup();
    controller.receive({ type: 'send', text: 'x', images: [{ name: 'a.png', data }] });
    await vi.waitFor(() => expect(run).toHaveBeenCalled());
    expect(run.mock.calls[0]?.[2]).toEqual([picture('a.png')]);
  });

  it('refuses a file that is not a picture and gives the words back', async () => {
    const { controller, run, sent } = setup();
    const text = Buffer.from('hello').toString('base64');
    controller.receive({
      type: 'send',
      text: 'x',
      images: [{ name: 'a.png', data: text }],
    });
    await vi.waitFor(() => expect(sent).toContainEqual({ type: 'rejected', text: 'x' }));
    expect(run).not.toHaveBeenCalled();
    expect(JSON.stringify(controller.items)).toContain('not a picture');
  });

  it('gives the words and pictures back when no model is set up', async () => {
    const sent: ToWebview[] = [];
    const controller = new ChatController(() => ({
      run: async () => ({ refused: true }),
    }));
    controller.attach((m) => sent.push(m));
    controller.receive({ type: 'send', text: 'x', images: [{ name: 'a.png', data }] });
    await vi.waitFor(() => expect(sent).toContainEqual({ type: 'rejected', text: 'x' }));
  });

  // A hidden panel is rebuilt, so the extension keeps what was not sent yet.
  it('holds unsent pictures and hands them back when the page loads again', () => {
    const { controller, sent } = setup();
    const images = [{ name: 'a.png', data, mediaType: 'image/png' as const }];
    controller.receive({ type: 'hold_pictures', images });
    controller.receive({ type: 'ready' });
    expect(sent.at(-1)).not.toBeUndefined();
    expect(sent).toContainEqual({ type: 'held_pictures', images });

    sent.length = 0;
    controller.receive({ type: 'hold_pictures', images: [] });
    controller.receive({ type: 'ready' });
    expect(sent.some((m) => m.type === 'held_pictures')).toBe(false);
  });

  it('accepts at most four pictures in one message', () => {
    const images = (n: number) => Array.from({ length: n }, () => ({ name: 'a', data }));
    expect(parseToHost({ type: 'send', text: 'x', images: images(4) })).toBeDefined();
    expect(parseToHost({ type: 'send', text: 'x', images: images(5) })).toBeUndefined();
  });
});
