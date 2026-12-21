import { createGeminiProvider } from '../../src/core/providers/gemini';
import { geminiFixture } from '../fixtures/providers/gemini';
import { describeProviderContract } from './contract';

const reply = (name: string) => ({ chunks: [geminiFixture(name)] });

describeProviderContract({
  name: 'gemini',
  createProvider: createGeminiProvider,
  scripts: {
    text: reply('text'),
    // Gemini sends a call's arguments whole; only the bytes arrive in pieces.
    fragmentedToolCall: reply('tool-call'),
    twoToolCalls: reply('two-tool-calls'),
    noUsage: reply('no-usage'),
    malformedJson: reply('malformed'),
    truncated: reply('truncated'),
    stall: { ...reply('truncated'), hang: 'stall' },
  },
});
