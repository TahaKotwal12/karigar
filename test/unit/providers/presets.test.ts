import { describe, expect, it } from 'vitest';
import { PRESETS } from '../../../src/core/providers/presets';

const LOCAL = ['ollama', 'lmstudio', 'vllm'];

describe('presets', () => {
  it('covers every service in docs/PROVIDERS.md', () => {
    expect(PRESETS.map((p) => p.id).sort()).toEqual(
      [
        'openai',
        'anthropic',
        'gemini',
        'openrouter',
        'ollama',
        'lmstudio',
        'groq',
        'deepseek',
        'mistral',
        'xai',
        'together',
        'fireworks',
        'cerebras',
        'vllm',
        'azure',
        'custom',
      ].sort(),
    );
  });

  it.each(PRESETS)('has safe, complete fields: $id', (preset) => {
    expect(preset.label.length).toBeGreaterThan(0);
    expect(preset.notes.length).toBeGreaterThan(0);
    if (preset.id === 'custom') return expect(preset.baseUrl).toBe('');
    const url = new URL(preset.baseUrl);
    expect(url.protocol).toBe(LOCAL.includes(preset.id) ? 'http:' : 'https:');
    if (url.protocol === 'http:') expect(url.hostname).toBe('localhost');
    expect(preset.docsUrl).toMatch(/^https:\/\//);
    if (preset.keyUrl) expect(preset.keyUrl).toMatch(/^https:\/\//);
  });

  it('holds no model prices', () => {
    expect(JSON.stringify(PRESETS)).not.toMatch(/price/i);
  });

  it('echoes reasoning only for DeepSeek, which requires it', () => {
    const echoing = PRESETS.filter((p) => p.options?.echoReasoning).map((p) => p.id);

    expect(echoing).toEqual(['deepseek']);
  });
});
