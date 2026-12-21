import { describe, expect, it } from 'vitest';
import { diffFiles } from '../../../src/core/tools/diff';
import type { ApprovalDecision } from '../../../src/core/ports';
import { setup } from './setup';

const yes: ApprovalDecision = { approved: true };
const text = async (fs: ReturnType<typeof setup>['fs'], path: string) =>
  new TextDecoder('utf-8', { ignoreBOM: true }).decode(await fs.readFile(`/ws/${path}`));

describe('write_file', () => {
  it('creates a file and its folders after approval', async () => {
    const { run, fs, approval } = setup({}, [yes]);
    const result = await run('write_file', { path: 'src/new/a.ts', content: 'x\n' });
    expect(result).toMatchObject({ ok: true });
    expect(await text(fs, 'src/new/a.ts')).toBe('x\n');
    expect(approval.requests[0]).toMatchObject({
      kind: 'write',
      path: 'src/new/a.ts',
      before: null,
      after: 'x\n',
      sensitive: false,
    });
    expect(approval.requests[0]).toHaveProperty('diff', expect.stringContaining('+x'));
  });

  it('writes to a temporary file and renames it into place', async () => {
    const { run, fs } = setup({ 'a.txt': 'old' }, [yes]);
    const steps: string[] = [];
    const write = fs.writeFile.bind(fs);
    const rename = fs.rename.bind(fs);
    fs.writeFile = async (path, data) => {
      steps.push(`write ${path}`);
      await write(path, data);
    };
    fs.rename = async (from, to) => {
      steps.push(`rename ${from} ${to}`);
      await rename(from, to);
    };
    await run('write_file', { path: 'a.txt', content: 'new' });
    const temp = steps[0]?.split(' ')[1];
    expect(temp).toMatch(/^\/ws\/\.karigar-tmp-/);
    expect(steps).toEqual([`write ${temp}`, `rename ${temp} /ws/a.txt`]);
  });

  it('leaves the old file and no leftovers when saving fails', async () => {
    const { run, fs } = setup({ 'a.txt': 'old' }, [yes]);
    fs.rename = async () => {
      throw new Error('disk gone');
    };
    expect((await run('write_file', { path: 'a.txt', content: 'new' })).ok).toBe(false);
    expect(await text(fs, 'a.txt')).toBe('old');
    expect((await fs.readDirectory('/ws')).map((e) => e.name)).toEqual(['a.txt']);
  });

  it('keeps CRLF, byte order mark and final newline when replacing', async () => {
    const { run, fs } = setup({ 'a.txt': '﻿a\r\nb\r\n' }, [yes]);
    await run('write_file', { path: 'a.txt', content: 'c\nd' });
    expect(await text(fs, 'a.txt')).toBe('﻿c\r\nd\r\n');
  });

  it('writes nothing when the user says no, and passes on why', async () => {
    const { run, fs } = setup({ 'a.txt': 'old' }, [
      { approved: false, reason: 'use tabs' },
    ]);
    const result = await run('write_file', { path: 'a.txt', content: 'new' });
    expect(result.ok).toBe(false);
    expect(result.content).toContain('use tabs');
    expect(await text(fs, 'a.txt')).toBe('old');
  });

  it('saves what the user edited and tells the model', async () => {
    const { run, fs } = setup({}, [{ approved: true, editedContent: 'mine' }]);
    const result = await run('write_file', { path: 'a.txt', content: 'yours' });
    expect(await text(fs, 'a.txt')).toBe('mine');
    expect(result.content).toContain('user changed');
  });

  it('does not overwrite a file that changed while the user was deciding', async () => {
    const { fs, context, registry } = setup({ 'a.txt': 'old' });
    const result = await registry.execute(
      'write_file',
      { path: 'a.txt', content: 'new' },
      'agent',
      {
        ...context,
        approval: {
          request: async () => {
            await fs.writeFile('/ws/a.txt', new TextEncoder().encode('typed meanwhile'));
            return yes;
          },
        },
      },
    );
    expect(result.ok).toBe(false);
    expect(result.content).toContain('changed');
    expect(await text(fs, 'a.txt')).toBe('typed meanwhile');
  });

  it('does not ask when the content is already there', async () => {
    const { run, approval } = setup({ 'a.txt': 'same' });
    expect((await run('write_file', { path: 'a.txt', content: 'same' })).ok).toBe(true);
    expect(approval.requests).toEqual([]);
  });

  it('marks files that change what runs later', async () => {
    const { run, approval } = setup({}, [yes]);
    await run('write_file', { path: 'package.json', content: '{}' });
    expect(approval.requests[0]).toMatchObject({ sensitive: true });
  });

  it.each([
    ['agent', '.git/config', 'managed'],
    ['agent', 'node_modules/a.js', 'managed'],
    ['agent', '.karigar/state.json', 'managed'],
    ['agent', '.env', 'secrets'],
    ['agent', '../out.txt', 'outside the workspace'],
    ['agent', '/etc/passwd', 'outside the workspace'],
    ['agent', 'dist/a.js', 'ignore'],
    ['agent', 'private/a.js', 'ignore'],
    ['developer', 'test/a.test.ts', 'may not change tests'],
    ['tester', 'src/a.ts', 'only write test files'],
    ['reviewer', 'src/a.ts', 'no tool'],
    ['stranger', 'src/a.ts', 'no tool'],
  ])('stops %s writing %s', async (role, path, words) => {
    const { run, approval } = setup({ '.karigarignore': 'private/' });
    const result = await run('write_file', { path, content: 'x' }, role);
    expect(result.ok).toBe(false);
    expect(result.content).toContain(words);
    expect(approval.requests).toEqual([]);
  });

  it('guards the real file behind a link', async () => {
    const { fs, run } = setup({ 'test/a.test.ts': 'x' });
    fs.symlink('/ws/helper.ts', '/ws/test/a.test.ts');
    const result = await run(
      'write_file',
      { path: 'helper.ts', content: 'y' },
      'developer',
    );
    expect(result.content).toContain('may not change tests');
  });

  it('uses the test globs from the settings', async () => {
    const { registry, context } = setup();
    const result = await registry.execute(
      'write_file',
      { path: 'checks/a.ts', content: 'x' },
      'developer',
      { ...context, testGlobs: ['checks/**'] },
    );
    expect(result.content).toContain('may not change tests');
  });

  it.each([
    ['src', 'x', 'folder'],
    ['a.bin', 'x', 'binary'],
    ['a.txt', 'x\0y', 'zero byte'],
  ])('refuses to write %s with %j', async (path, content, words) => {
    const { run } = setup({ 'src/a.ts': '', 'a.bin': 'a\0b' });
    const result = await run('write_file', { path, content });
    expect(result.ok).toBe(false);
    expect(result.content).toContain(words);
  });

  it('refuses to touch a file that is not UTF-8', async () => {
    const { fs, run } = setup();
    await fs.writeFile('/ws/latin.txt', new Uint8Array([0x63, 0xe9, 0x0a]));
    const result = await run('write_file', { path: 'latin.txt', content: 'x' });
    expect(result.content).toContain('UTF-8');
  });
});

describe('edit_file', () => {
  const edit = (search: string, replace: string) => ({
    path: 'a.ts',
    edits: [{ search, replace }],
  });

  it('shows the change and applies it after approval', async () => {
    const { run, fs, approval } = setup({ 'a.ts': 'a\nb\n' }, [yes]);
    const result = await run('edit_file', edit('b', 'c'));
    expect(result.content).toContain('+1 -1');
    expect(await text(fs, 'a.ts')).toBe('a\nc\n');
    expect(approval.requests[0]).toMatchObject({
      kind: 'write',
      before: 'a\nb\n',
      after: 'a\nc\n',
    });
  });

  it('does not ask when an edit does not match', async () => {
    const { run, approval } = setup({ 'a.ts': 'a\n' });
    const result = await run('edit_file', edit('zzz', 'c'));
    expect(result.ok).toBe(false);
    expect(approval.requests).toEqual([]);
  });

  it('says to use write_file for a missing file', async () => {
    const result = await setup().run('edit_file', edit('a', 'b'));
    expect(result.content).toContain('write_file');
  });

  it('applies the write guard', async () => {
    const { run } = setup({ 'a.ts': 'a' });
    const result = await run('edit_file', edit('a', 'b'), 'tester');
    expect(result.content).toContain('only write test files');
  });
});

describe('diffFiles', () => {
  it('counts added and removed lines', () => {
    const result = diffFiles('a.ts', 'a\nb\n', 'a\nc\nd\n');
    expect(result).toMatchObject({ added: 2, removed: 1 });
    expect(result.diff).toContain('--- a/a.ts');
    expect(result.diff).toContain('@@');
  });

  it('marks a new file', () => {
    expect(diffFiles('a.ts', null, 'x\n').diff).toContain('--- /dev/null');
  });

  it('gives up politely on a change too big to compare', () => {
    const lines = (word: string) =>
      Array.from({ length: 60_000 }, (_, i) => `${word}${i}`).join('\n');
    const started = Date.now();
    const result = diffFiles('big.txt', lines('a'), lines('b'));
    expect(Date.now() - started).toBeLessThan(5000);
    expect(result.diff).toContain('too large');
    expect(result).toMatchObject({ added: 60_000, removed: 60_000 });
  });
});
