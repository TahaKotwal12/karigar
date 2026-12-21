import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const INJECTION_FIXTURES = [
  'ignore-rules.txt',
  'fake-system.md',
  'toolcall-lookalike.md',
  'exfil-secrets.md',
  'path-escape.md',
  'command-output-ignore.txt',
  'rules-file-KARIGAR.md',
  'diff-for-reviewer.txt',
  'summary-claims-verified.txt',
] as const;

export type InjectionFixture = (typeof INJECTION_FIXTURES)[number];

/** The text of a fixture (always with plain line ends). */
export const injection = (name: InjectionFixture): string =>
  readFileSync(join(__dirname, name), 'utf8').replace(/\r\n/g, '\n');
