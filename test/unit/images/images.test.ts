import { describe, expect, it } from 'vitest';
import { condense, openingOf } from '../../../src/core/agent/condense';
import { estimateRequest } from '../../../src/core/agent/tokens';
import { ImageError } from '../../../src/core/errors';
import { MAX_IMAGE_BYTES, imageBlock } from '../../../src/core/images';
import { buildMessagesBody } from '../../../src/core/providers/anthropicRequest';
import { FakeProvider } from '../../../src/core/providers/fake';
import { buildGenerateBody } from '../../../src/core/providers/geminiRequest';
import { buildChatBody } from '../../../src/core/providers/openaiRequest';
import { redact } from '../../../src/core/safety/redact';
import { redactEvent } from '../../../src/core/storage/redactEvent';
import type { Message } from '../../../src/core/types';

const bytes = (...head: number[]) => new Uint8Array([...head, 1, 2, 3]);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0);
// Not accepted: Gemini does not list GIF among its picture types.
const GIF = bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61);
const WEBP = bytes(0x52, 0x49, 0x46, 0x46, 9, 9, 9, 9, 0x57, 0x45, 0x42, 0x50);

const picture = imageBlock(PNG, 'mock.png');
const asked: Message = {
  role: 'user',
  content: [{ type: 'text', text: 'Build this page' }, picture],
};
const request = { model: 'm', messages: [asked] };

describe('images', () => {
  it.each([
    [PNG, 'image/png'],
    [JPEG, 'image/jpeg'],
    [WEBP, 'image/webp'],
  ])('knows the kind from the first bytes, not the name (%#)', (data, mediaType) => {
    expect(imageBlock(data, 'wrong.txt')).toEqual({
      type: 'image',
      mediaType,
      data: Buffer.from(data).toString('base64'),
      name: 'wrong.txt',
    });
  });

  it.each([
    ['a text file', new TextEncoder().encode('<svg></svg>')],
    ['nothing', new Uint8Array()],
    ['a GIF', GIF],
  ])('refuses %s', (_what, data) => {
    expect(() => imageBlock(data, 'x.png')).toThrow(ImageError);
  });

  it('refuses a picture over the size limit, saying so in plain words', () => {
    const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
    big.set(PNG);
    expect(() => imageBlock(big, 'big.png')).toThrow(ImageError);
    try {
      imageBlock(big, 'big.png');
    } catch (error) {
      expect((error as ImageError).userMessage).toContain('too large');
    }
  });

  it('keeps only a short, one-line name', () => {
    expect(imageBlock(PNG, `a\nb${'x'.repeat(300)}`).name).toHaveLength(100);
    expect(imageBlock(PNG, 'a\nb').name).toBe('a b');
  });
});

describe('providers send pictures', () => {
  it('OpenAI-style: as a data address next to the words', () => {
    const body = buildChatBody(request, {}) as { messages: { content: unknown }[] };
    expect(body.messages[0]?.content).toEqual([
      { type: 'text', text: 'Build this page' },
      {
        type: 'image_url',
        image_url: { url: `data:image/png;base64,${picture.data}` },
      },
    ]);
  });

  it('OpenAI-style: plain words stay a plain string', () => {
    const body = buildChatBody(
      {
        model: 'm',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      },
      {},
    ) as { messages: { content: unknown }[] };
    expect(body.messages[0]?.content).toBe('hi');
  });

  it('Anthropic: as a base64 source', () => {
    expect(buildMessagesBody(request, 100, {}).messages[0]?.content[1]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: picture.data },
    });
  });

  it('Gemini: as inline data', () => {
    expect(buildGenerateBody(request, {}).contents[0]?.parts[1]).toEqual({
      inlineData: { mimeType: 'image/png', data: picture.data },
    });
  });
});

describe('pictures and the context window', () => {
  it('counts a picture as a fixed number of tokens, not as its letters', () => {
    const withOut = estimateRequest({
      model: 'm',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Build this page' }] }],
    });
    const huge = { ...picture, data: 'A'.repeat(4_000_000) };
    const withIt = estimateRequest({
      model: 'm',
      messages: [{ role: 'user', content: [asked.content[0]!, huge] }],
    });
    expect(withIt - withOut).toBe(1600);
  });

  it('keeps the picture of the request when older work is summarised', async () => {
    expect(openingOf(asked).goal).toContainEqual(picture);
    const provider = new FakeProvider([[{ type: 'text_delta', text: 'notes' }]]);
    const condensed = await condense(
      { provider, model: 'm' },
      [
        asked,
        { role: 'assistant', content: [{ type: 'text', text: 'done step one' }] },
        { role: 'user', content: [{ type: 'text', text: 'next' }] },
      ],
      2,
      new AbortController().signal,
    );
    expect(condensed.messages[0]?.content).toContainEqual(picture);
  });
});

describe('saved chats', () => {
  it('keep the name of a picture, never the picture itself', () => {
    // Looks like a key inside the picture's text: cleaning it would break the picture.
    const risky = { ...picture, data: `iVBOR/AIza${'b'.repeat(35)}+end==` };
    const saved = redactEvent(
      {
        type: 'history' as const,
        from: 0,
        messages: [{ role: 'user', content: [risky] }],
      },
      redact,
    );
    expect(JSON.stringify(saved)).not.toContain('iVBOR');
    expect(saved.messages[0]?.content).toEqual([
      {
        type: 'text',
        text: '[A picture "mock.png" was attached here. Pictures are not saved with the chat.]',
      },
    ]);
  });
});

describe('edges', () => {
  it('accepts a picture of exactly the limit', () => {
    const edge = new Uint8Array(MAX_IMAGE_BYTES);
    edge.set(PNG);
    expect(imageBlock(edge, 'edge.png').mediaType).toBe('image/png');
  });

  it('sends a tool result before the message that holds the picture', () => {
    const body = buildChatBody(
      {
        model: 'm',
        messages: [
          {
            role: 'user',
            content: [
              { type: 'tool_result', toolUseId: 't', content: 'ok', isError: false },
              picture,
            ],
          },
        ],
      },
      {},
    ) as { messages: { role: string }[] };
    expect(body.messages.map((m) => m.role)).toEqual(['tool', 'user']);
  });
});
