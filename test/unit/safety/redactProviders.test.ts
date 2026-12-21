import { describe, expect, it } from 'vitest';
import { PRESETS } from '../../../src/core/providers/presets';
import { createRedactor, redact } from '../../../src/core/safety/redact';

// Built from pieces so no scanner mistakes a made-up value for a real key.
const filler = (n: number) => 'aB3dE6gH9k'.repeat(10).slice(0, n);
const hex = (n: number) => '0f9a8b7c6d'.repeat(10).slice(0, n);

/** Keys that can be recognised by their shape alone. */
const SHAPED: Record<string, string> = {
  openai: 'sk-proj-' + filler(60),
  anthropic: 'sk-ant-api03-' + filler(60),
  gemini: 'AIza' + filler(35),
  openrouter: 'sk-or-v1-' + hex(64),
  groq: 'gsk_' + filler(52),
  deepseek: 'sk-' + hex(32),
  xai: 'xai-' + filler(60),
  fireworks: 'fw_' + filler(24),
  cerebras: 'csk-' + filler(48),
};

/** Keys that look like any other text: only the saved value itself can hide them. */
const SHAPELESS: Record<string, string> = {
  mistral: filler(32),
  together: hex(64),
  azure: hex(32),
  custom: 'my-own-server-key-' + hex(8),
};

describe('redaction for every provider preset', () => {
  it('hides a newer-style Together key by its shape', () => {
    expect(redact(`for ${'tgp_v1_' + filler(40)} now`)).toBe('for [redacted] now');
  });

  it('has a sample for every preset that takes a key', () => {
    const keyed = PRESETS.filter((p) => p.authStyle !== 'none').map((p) => p.id);

    expect(Object.keys({ ...SHAPED, ...SHAPELESS }).sort()).toEqual(keyed.sort());
  });

  it.each(Object.entries(SHAPED))('hides a %s key by its shape', (_id, key) => {
    expect(redact(`error for ${key} now`)).toBe('error for [redacted] now');
  });

  it.each(Object.entries(SHAPELESS))('hides a saved %s key', (_id, key) => {
    expect(createRedactor([key])(`error for ${key} now`)).toBe(
      'error for [redacted] now',
    );
  });

  // The known limit (docs/LIMITATIONS.md). If this ever fails, update that page.
  it.each(['mistral', 'together', 'azure'])(
    'cannot recognise a bare %s key it was never told about',
    (id) => {
      const key = SHAPELESS[id] as string;

      expect(redact(`error for ${key} now`)).toContain(key);
    },
  );
});
