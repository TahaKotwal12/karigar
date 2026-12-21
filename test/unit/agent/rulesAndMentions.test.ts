import { describe, expect, it } from 'vitest';
import { environmentDetails } from '../../../src/core/agent/environment';
import { expandMentions, parseMentions } from '../../../src/core/agent/mentions';
import { loadRules } from '../../../src/core/agent/rules';
import { setup } from '../tools/setup';

describe('loadRules', () => {
  it('loads the rule files in a fixed order, each labelled', async () => {
    const { fs } = setup({
      '.karigarrules': 'four',
      'CLAUDE.md': 'three',
      'AGENTS.md': 'two',
      'KARIGAR.md': 'one',
      'sub/KARIGAR.md': 'not this',
    });
    const rules = await loadRules(fs, '/ws', 'linux');
    expect(rules.files).toEqual([
      'KARIGAR.md',
      'AGENTS.md',
      'CLAUDE.md',
      '.karigarrules',
    ]);
    expect(rules.text).toMatch(/KARIGAR\.md[\s\S]*one[\s\S]*AGENTS\.md[\s\S]*two/);
    expect(rules.text).not.toContain('not this');
  });

  it('says so when there are none', async () => {
    expect(await loadRules(setup().fs, '/ws', 'linux')).toEqual({
      text: '',
      files: [],
      warnings: [],
    });
  });

  it('caps each file and the total', async () => {
    const big = 'r'.repeat(30_000);
    const { fs } = setup({
      'KARIGAR.md': big,
      'AGENTS.md': big,
      'CLAUDE.md': big,
      '.karigarrules': 'last',
    });
    const rules = await loadRules(fs, '/ws', 'linux');
    expect(rules.text.length).toBeLessThan(41_000);
    expect(rules.warnings.join()).toContain('KARIGAR.md');
    expect(rules.warnings.join()).toContain('.karigarrules');
  });

  it('skips binary files, folders and links that leave the workspace', async () => {
    const { fs } = setup({ 'KARIGAR.md': 'a\0b', 'AGENTS.md/x': 'y' });
    await fs.writeFile('/out/secret', new TextEncoder().encode('TOPSECRET'));
    fs.symlink('/ws/CLAUDE.md', '/out/secret');
    const rules = await loadRules(fs, '/ws', 'linux');
    expect(rules.text).toBe('');
    expect(rules.warnings).toHaveLength(3);
  });
});

describe('parseMentions', () => {
  it.each([
    ['look at @src/a.ts please', ['src/a.ts']],
    ['@src/a.ts, @lib/ and @README.md.', ['src/a.ts', 'lib/', 'README.md']],
    ['(@a.ts) `@code.ts`', ['a.ts']],
    ['@"my docs/a b.md" now', ['my docs/a b.md']],
    ['mail me@example.com or @@x', []],
    ['@a.ts and again @a.ts', ['a.ts']],
    ['fix @problems', ['problems']],
  ])('reads %j', (text, paths) => {
    expect(parseMentions(text)).toEqual(paths);
  });

  it('stops at ten', () => {
    const text = Array.from({ length: 30 }, (_, i) => `@f${i}`).join(' ');
    expect(parseMentions(text)).toHaveLength(10);
  });
});

describe('expandMentions', () => {
  const files = {
    'src/a.ts': 'const a = 1;',
    'src/b.ts': '',
    '.gitignore': 'private.txt',
    'private.txt': 'HIDDEN',
    '.env': 'KEY=1',
    'bin.dat': 'x\0',
    'big.txt': 'line\n'.repeat(20_000),
  };

  it('attaches a file as data, with line numbers', async () => {
    const { context } = setup(files);
    const { text } = await expandMentions(context, 'see @src/a.ts');
    expect(text).toContain('@src/a.ts');
    expect(text).toContain('<untrusted_data');
    expect(text).toContain('1 | const a = 1;');
  });

  it('attaches a folder listing', async () => {
    const { text } = await expandMentions(setup(files).context, '@src/');
    expect(text).toContain('src/b.ts');
  });

  it.each([
    ['@private.txt', 'ignore'],
    ['@../etc/passwd', 'outside the workspace'],
    ['@bin.dat', 'binary'],
    ['@missing/file.ts', 'does not exist'],
  ])('explains why %s was not attached', async (mention, words) => {
    const result = await expandMentions(setup(files).context, mention);
    expect(result.text).toBe('');
    expect(result.notes.join()).toContain(words);
    expect(result.text).not.toContain('HIDDEN');
  });

  it('says nothing about a word that is not a file', async () => {
    const result = await expandMentions(setup(files).context, 'thanks @alice');
    expect(result).toEqual({ text: '', notes: [] });
  });

  it('asks before attaching an env file', async () => {
    const { context, approval } = setup(files, [{ approved: false }]);
    const result = await expandMentions(context, '@.env');
    expect(approval.requests[0]).toMatchObject({ kind: 'read' });
    expect(result.text).not.toContain('KEY=1');
  });

  it('caps each attachment and all of them together', async () => {
    const { context } = setup({
      'a.txt': 'a'.repeat(50_000),
      'b.txt': 'b'.repeat(50_000),
      'c.txt': 'c'.repeat(50_000),
      'd.txt': 'd'.repeat(50_000),
    });
    const result = await expandMentions(context, '@a.txt @b.txt @c.txt @d.txt');
    expect(result.text.length).toBeLessThan(62_000);
    expect(result.text).toContain('cut off');
    expect(result.notes.join()).toContain('d.txt');
  });

  it('uses the editor problems when there are any, else says they are not available', async () => {
    const { context } = setup();
    expect((await expandMentions(context, '@problems')).notes.join()).toContain(
      'not available',
    );
    const found = await expandMentions(context, '@problems', async () => 'a.ts:1 broken');
    expect(found.text).toContain('a.ts:1 broken');
  });
});

describe('environmentDetails', () => {
  it('fills the variables of the system prompt', () => {
    const details = environmentDetails({
      platform: 'win32',
      root: 'C:\\proj',
      now: Date.UTC(2026, 11, 9),
    });
    expect(details).toEqual({
      os: 'Windows',
      shell: 'cmd.exe',
      date: '2026-12-09',
      workspace_root: 'C:\\proj',
    });
    expect(environmentDetails({ platform: 'darwin', root: '/p', now: 0 }).shell).toBe(
      'sh',
    );
  });
});
