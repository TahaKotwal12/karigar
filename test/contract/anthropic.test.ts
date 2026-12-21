import { createAnthropicProvider } from '../../src/core/providers/anthropic';
import { anthropicFixture } from '../fixtures/providers/anthropic';
import { describeProviderContract } from './contract';

const reply = (name: string) => ({ chunks: [anthropicFixture(name)] });

describeProviderContract({
  name: 'anthropic',
  createProvider: createAnthropicProvider,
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
