import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderSystemPrompt, renderTemplate } from '../../../src/core/agent/prompts';

const environment = {
  os: 'Linux',
  shell: 'sh',
  date: '2026-01-02',
  workspace_root: '/ws',
};

describe('prompts', () => {
  it('keeps the shipped prompt the same as the reference', () => {
    const read = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
    expect(read('src/core/prompts/system_base.md')).toBe(
      read('reference/prompts/system_base.md'),
    );
  });

  it('fills every blank when rendering the system prompt', () => {
    const text = renderSystemPrompt({
      mode: 'act',
      environment,
      projectRules: 'Use tabs.',
    });
    expect(text).toContain('MODE: act');
    expect(text).toContain('Workspace root: /ws');
    expect(text).toContain('Use tabs.');
    expect(text).not.toContain('{{');
  });

  it('throws when a variable is missing', () => {
    expect(() => renderTemplate('a {{b}}', {})).toThrow('b');
    expect(() => renderTemplate('{{toString}}', {})).toThrow('toString');
  });

  it('does not expand blanks or "$" found inside a value', () => {
    expect(renderTemplate('{{a}}', { a: '{{b}} $&' })).toBe('{{b}} $&');
  });
});
