import { describeProviderContract } from './contract';
import { createMockAdapter } from './mockAdapter';
import type { MockResponse } from './mockServer';

const frame = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
const done = 'data: [DONE]\n\n';
const reply = (...values: unknown[]): MockResponse => ({
  chunks: [...values.map(frame), done],
});
const text = (v: string) => ({ t: 'text', v });
const tool = (index: number, args: string, name?: string) => ({
  t: 'tool',
  index,
  name,
  args,
});

describeProviderContract({
  name: 'mock adapter',
  createProvider: createMockAdapter,
  scripts: {
    text: reply(text('Hel'), text('lo'), { t: 'usage', in: 5, out: 2 }),
    fragmentedToolCall: reply(
      tool(0, '{"pa', 'read_file'),
      tool(0, 'th":"a'),
      tool(0, '.ts"}'),
    ),
    twoToolCalls: reply(
      tool(0, '{"path":"a.ts"}', 'read_file'),
      tool(1, '{"path":"."}', 'list_files'),
    ),
    noUsage: reply(text('hi')),
    malformedJson: { chunks: ['data: {"t":"text",\n\n', done] },
    truncated: { chunks: [frame(text('Hel'))] },
    stall: { chunks: [frame(text('Hel'))], hang: 'stall' },
  },
});
