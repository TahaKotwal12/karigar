/** The role, rules and pipeline guides quote limits and screen words: hold them to the code. */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RULE_FILES } from '../../../src/core/agent/rules';
import { DEFAULT_BUDGET, DEFAULT_SAFETY } from '../../../src/core/config';
import { VERDICTS } from '../../../src/core/pipeline/report';
import {
  buildRole,
  defaultRoles,
  KNOWN_VARIABLES,
} from '../../../src/core/pipeline/roles';

const root = resolve(__dirname, '../../..');
const read = (path: string) =>
  readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');

describe('CUSTOM_AGENTS', () => {
  const guide = read('docs/guides/CUSTOM_AGENTS.md');
  const examples = [
    ...guide.matchAll(/<!-- role file: (\S+) -->\n```md\n([\s\S]*?)\n```/g),
  ];

  it('shows examples that Karigar really accepts', () => {
    expect(examples.length).toBeGreaterThan(0);
    for (const [, name = '', source = ''] of examples)
      expect(buildRole(name, source)).toMatchObject({ ok: true });
  });

  it('gives every built-in role its real step limit', () => {
    for (const role of Object.values(defaultRoles()))
      expect(guide).toMatch(
        new RegExp(`^\\| ${role.name} \\|.*\\| ${role.maxIterations} \\|$`, 'm'),
      );
  });

  it('lists every blank a prompt may use', () => {
    for (const blank of KNOWN_VARIABLES) expect(guide).toContain(`\`${blank}\``);
  });
});

describe('RULES_FILES', () => {
  const guide = read('docs/guides/RULES_FILES.md');

  it('names the rules files in the order they are used', () => {
    const at = RULE_FILES.map((name) => guide.indexOf(`\`${name}\``));

    expect(at.every((i) => i >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it('states the size limits', () => {
    for (const limit of ['16,000', '40,000', '1 MB']) expect(guide).toContain(limit);
  });
});

describe('PIPELINE_GUIDE', () => {
  const guide = read('docs/guides/PIPELINE_GUIDE.md');
  const screen = ['GateCard', 'PlanGate', 'Checkpoints', 'RunHistory', 'RequirementBox']
    .map((name) => read(`webview/src/pipeline/${name}.tsx`))
    .join('\n');

  it('quotes headings and buttons the screen really has', () => {
    for (const words of [
      'Start pipeline',
      'Check the plan',
      'The spending limit was reached',
      'How are the tests run?',
      'keep the changes?',
      'Go back',
      'Earlier runs',
    ]) {
      expect(screen).toContain(words);
      expect(guide).toContain(words);
    }
  });

  it('explains every verdict and the default limits', () => {
    for (const verdict of VERDICTS) expect(guide).toContain(`**${verdict}**`);
    for (const glob of DEFAULT_SAFETY.testPathGlobs)
      expect(guide).toContain(`\`${glob}\``);
    expect(guide).toContain(`${DEFAULT_BUDGET.maxRetriesPerTask} times`);
  });
});
