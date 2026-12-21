import { createOpenAICompatibleProvider } from '../../src/core/providers/openai-compatible';
import { openaiFixture } from '../fixtures/providers/openai';
import { describeProviderContract } from './contract';

const reply = (name: string) => ({ chunks: [openaiFixture(name)] });

describeProviderContract({
  name: 'openai-compatible',
  createProvider: createOpenAICompatibleProvider,
  scripts: {
    text: reply('text'),
    fragmentedToolCall: reply('fragmented-tool-call'),
    twoToolCalls: reply('two-tool-calls'),
    noUsage: reply('no-usage'),
    malformedJson: reply('malformed'),
    truncated: reply('truncated'),
    stall: { ...reply('truncated'), hang: 'stall' },
  },
});
