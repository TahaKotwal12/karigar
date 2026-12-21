import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

async function ruleIds(code: string, filePath: string): Promise<string[]> {
  // Type-free lint of a file that does not exist on disk.
  const [result] = await new ESLint().lintText(code, { filePath });
  return (result?.messages ?? []).map((m) => m.ruleId ?? m.message);
}

describe('lintRules', () => {
  it.each([
    `import * as vscode from 'vscode';\nexport const a = vscode;`,
    `import type { Uri } from 'vscode';\nexport type A = Uri;`,
    `export { Uri } from 'vscode';`,
  ])('rejects a static vscode import when the file is in core: %s', async (code) => {
    expect(await ruleIds(code, 'src/core/sample.ts')).toContain('no-restricted-imports');
  });

  it.each([
    `export const a = import('vscode');`,
    `export type A = import('vscode').Uri;`,
    `declare const require: (id: string) => unknown;\nexport const a = require('vscode');`,
  ])('rejects an indirect vscode import when the file is in core: %s', async (code) => {
    expect(await ruleIds(code, 'src/core/nested/sample.ts')).toContain(
      'no-restricted-syntax',
    );
  });

  it.each([
    ['export const a = import(`vscode`);', 'src/core/sample.ts', 'no-restricted-syntax'],
    ["export * from 'vscode';", 'src/core/sample.mts', 'no-restricted-imports'],
    ["export * from '../host';", 'src/core/sample.ts', 'no-restricted-imports'],
    ["export * from '../../host/ids';", 'src/core/a/b.ts', 'no-restricted-imports'],
  ])('closes the loophole when core uses %s in %s', async (code, file, rule) => {
    expect(await ruleIds(code, file)).toContain(rule);
  });

  it('allows a vscode import when the file is in host', async () => {
    const code = `import * as vscode from 'vscode';\nexport const a = vscode;`;

    expect(await ruleIds(code, 'src/host/sample.ts')).toEqual([]);
  });

  it.each(['src/core/sample.ts', 'src/host/sample.ts', 'webview/src/sample.ts'])(
    'rejects the zod import that cannot be trimmed, in %s',
    async (file) => {
      const code = `import { z } from 'zod';\nexport const a = z.string();`;

      expect(await ruleIds(code, file)).toContain('no-restricted-syntax');
    },
  );

  it.each([`import z from 'zod';`, `import { z } from 'zod/v4';`])(
    'also rejects %s',
    async (line) => {
      const code = `${line}\nexport const a = z.string();`;

      expect(await ruleIds(code, 'src/host/sample.ts')).toContain('no-restricted-syntax');
    },
  );

  it.each([
    `import * as z from 'zod';\nexport const a = z.string();`,
    `import type { z } from 'zod';\nexport type A = z.ZodString;`,
  ])('allows %s', async (code) => {
    expect(await ruleIds(code, 'src/core/sample.ts')).toEqual([]);
  });

  it('rejects any when used as a type', async () => {
    const ids = await ruleIds('export const a: any = 1;', 'src/host/sample.ts');

    expect(ids).toContain('@typescript-eslint/no-explicit-any');
  });
});
