import { describe, expect, it } from 'vitest';
import {
  MODES,
  allowedModes,
  recommendMode,
  resolveMode,
  roleForMode,
  toolNamesForMode,
} from '../../../src/core/modes';
import { createToolRegistry } from '../../../src/core/tools';

const registry = createToolRegistry();

describe('modes: the list', () => {
  it('has Ask, Act and Pipeline, in that order', () => {
    expect(MODES).toEqual(['ask', 'act', 'pipeline']);
  });
});

describe('modes: the tool list of each mode', () => {
  it('Ask gets only reading and talking tools, and no commands', () => {
    expect(toolNamesForMode('ask', registry).sort()).toEqual([
      'ask_followup_question',
      'attempt_completion',
      'list_files',
      'read_file',
      'search_files',
    ]);
  });

  it('Ask never gets a tool that writes or runs', () => {
    const names = toolNamesForMode('ask', registry);
    for (const banned of [
      'write_file',
      'edit_file',
      'create_document',
      'execute_command',
    ]) {
      expect(names).not.toContain(banned);
    }
  });

  it('Act gets every single-agent tool', () => {
    expect(toolNamesForMode('act', registry).sort()).toEqual(
      [
        'ask_followup_question',
        'attempt_completion',
        'edit_file',
        'create_document',
        'execute_command',
        'list_files',
        'read_file',
        'search_files',
        'write_file',
      ].sort(),
    );
  });

  it('Pipeline has no single-agent tools: each pipeline role picks its own', () => {
    expect(toolNamesForMode('pipeline', registry)).toEqual([]);
  });

  it('maps Ask to the read-only role and Act to the agent role', () => {
    expect(roleForMode('ask')).toBe('ask');
    expect(roleForMode('act')).toBe('agent');
    expect(roleForMode('pipeline')).toBeUndefined();
  });
});

describe('modes: Workspace Trust', () => {
  it('allows all three modes in a trusted workspace', () => {
    expect(allowedModes(true)).toEqual(['ask', 'act', 'pipeline']);
  });

  it('allows only Ask in an untrusted workspace', () => {
    expect(allowedModes(false)).toEqual(['ask']);
  });

  it.each([
    ['ask', true, 'ask', false],
    ['act', true, 'act', false],
    ['pipeline', true, 'pipeline', false],
    ['ask', false, 'ask', false],
    ['act', false, 'ask', true],
    ['pipeline', false, 'ask', true],
  ] as const)(
    'asked for %s when trusted=%s gives %s (downgraded=%s)',
    (wanted, trusted, mode, downgraded) => {
      expect(resolveMode(wanted, trusted)).toEqual({ mode, downgraded });
    },
  );
});

describe('modes: the recommender', () => {
  const examples: Array<[string, boolean]> = [
    // Big work: suggest Pipeline.
    ['Add a login page with tests', true],
    [
      'Implement a new /orders endpoint across the api, service and database layers',
      true,
    ],
    ['Fix the bug where the cart total is wrong and add a test for it', true],
    ['Fix the failing tests in the payment module', true],
    ['Refactor the auth module into several files and keep the tests passing', true],
    ['Build a settings screen, write tests, and update the docs', true],
    ['Migrate every component to the new API and add tests for each', true],
    ['Can you add a login page with tests?', true],
    [
      'Refactor the helpers across several files, rename the old ones and add tests',
      true,
    ],
    ['Implement the orders API across several files and add tests, ok?', true],
    // Small or not work at all: stay as chosen.
    ['What does the parse function do?', false],
    ['Explain how the router picks a page', false],
    ['Fix a typo in the README', false],
    ['Rename the variable x to count in this file', false],
    ['Add a comment above this function', false],
    ['Add a login page', false],
    ['Fix the crash in the parser', false],
    ['Add tests for the parser', false],
    ['hi', false],
    ['', false],
  ];

  it.each(examples)('"%s" -> suggest Pipeline: %s', (request, suggest) => {
    const result = recommendMode(request);
    expect(result.suggest).toBe(suggest);
    if (suggest) expect(result.reason.length).toBeGreaterThan(10);
  });

  it('gives plain words as the reason, naming what it saw', () => {
    expect(recommendMode('Add a login page with tests').reason).toMatch(/tests/i);
  });

  it('does not break on a very long request or odd characters', () => {
    const long = 'add a feature with tests '.repeat(2000) + '\u0000 <b>';
    expect(recommendMode(long).suggest).toBe(true);
  });
});
