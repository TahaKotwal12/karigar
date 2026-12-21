import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AbortedError } from '../../../src/core/errors';
import { callTool, hello, listTools } from '../../../src/core/mcp/client';
import { commandLine, processTransport } from '../../../src/host/mcpProcess';

const script = resolve(__dirname, '../../fakes/mcpServer.mjs');
const open: { close(): void }[] = [];
const system = { SystemRoot: process.env.SystemRoot ?? '' };

function start(mode = '', env: Record<string, string> = system, timeoutMs?: number) {
  const transport = processTransport({
    command: process.execPath,
    args: [script, mode],
    cwd: tmpdir(),
    env,
    timeoutMs,
  });
  open.push(transport);
  return transport;
}

afterEach(() => open.splice(0).forEach((t) => t.close()));

describe('mcp/process', () => {
  it('says hello, lists and calls when the program answers', async () => {
    const transport = start('', { ...system, DEMO_KEY: 'k1' });
    await hello(transport);
    expect((await listTools(transport)).map((t) => t.name)).toEqual(['echo']);
    const result = await callTool(transport, 'echo', { a: 1 });
    expect(result.text).toBe('{"a":1} key=k1 other=');
  });

  it('reports what the program printed when it stops at once', async () => {
    await expect(hello(start('crash'))).rejects.toMatchObject({
      code: 'connect',
      userMessage: expect.stringContaining('missing thing') as string,
    });
  });

  it('fails the waiting call and says it is gone when the program dies', async () => {
    const transport = start();
    await hello(transport);
    await expect(callTool(transport, 'die', {})).rejects.toMatchObject({
      code: 'connect',
    });
    expect(transport.alive?.()).toBe(false);
    await expect(callTool(transport, 'echo', {})).rejects.toMatchObject({
      code: 'connect',
    });
  });

  it('gives up when no answer comes in time', async () => {
    const transport = start('', system, 3000);
    await hello(transport);
    await expect(callTool(transport, 'silent', {})).rejects.toMatchObject({
      code: 'connect',
    });
  });

  it('stops waiting when the task is stopped', async () => {
    const transport = start();
    await hello(transport);
    const stop = new AbortController();
    const waiting = callTool(transport, 'silent', {}, stop.signal);
    stop.abort();
    await expect(waiting).rejects.toThrow(AbortedError);
  });

  it('reports a connection problem when the program does not exist', async () => {
    const transport = processTransport({
      command: 'no-such-program-here',
      args: [],
      cwd: tmpdir(),
      env: system,
    });
    open.push(transport);
    await expect(hello(transport)).rejects.toMatchObject({ code: 'connect' });
  });

  it('goes through the Windows shell with every part quoted', () => {
    const line = commandLine('npx', ['-y', 'a b', 'C:\\dir\\'], 'win32', 'C:\\Windows');
    expect(line).toEqual({
      file: 'C:\\Windows\\System32\\cmd.exe',
      args: ['/d', '/s', '/c', '"npx "-y" "a b" "C:\\dir\\\\""'],
      verbatim: true,
    });
  });

  it.each(['a&b', 'a|b', '%PATH%', 'a"b', 'a\nb', '!x!', 'a>b', 'a^b'])(
    'refuses %s on Windows',
    (part) => {
      expect(() => commandLine('npx', [part], 'win32', 'C:\\Windows')).toThrow(
        'cannot be run safely',
      );
    },
  );

  it('starts the program directly when not on Windows', () => {
    expect(commandLine('npx', ['a&b'], 'linux')).toEqual({
      file: 'npx',
      args: ['a&b'],
      verbatim: false,
    });
  });

  it.runIf(process.platform === 'win32')(
    'runs a .cmd found on the PATH, which then knows its own folder',
    () => {
      const bin = mkdtempSync(join(tmpdir(), 'karigar-bin-'));
      writeFileSync(join(bin, 'probe.cmd'), '@echo %~dp0\r\n');
      const { file, args, verbatim } = commandLine('probe', ['x'], 'win32');
      const ran = spawnSync(file, args, {
        cwd: tmpdir(),
        env: { SystemRoot: system.SystemRoot, PATH: bin, PATHEXT: '.CMD' },
        windowsVerbatimArguments: verbatim,
        encoding: 'utf8',
      });
      expect(ran.stdout.trim().toLowerCase()).toBe(`${bin}\\`.toLowerCase());
    },
  );

  it('keeps the quotes on a command whose path has a space', () => {
    const line = commandLine('C:\\My Tools\\a.cmd', [], 'win32', 'C:\\Windows');
    expect(line.args[3]).toBe('""C:\\My Tools\\a.cmd""');
  });

  it('makes its folder when it is not there yet', async () => {
    const cwd = join(mkdtempSync(join(tmpdir(), 'karigar-mcp-')), 'not', 'yet');
    const transport = processTransport({
      command: process.execPath,
      args: [script],
      cwd,
      env: system,
    });
    open.push(transport);
    await hello(transport);
    expect(existsSync(cwd)).toBe(true);
  });

  it('blacks out the saved key in what the program says', async () => {
    const transport = processTransport({
      command: process.execPath,
      args: [script],
      cwd: tmpdir(),
      env: { ...system, DEMO_KEY: 'plain-key-123' },
      secret: 'plain-key-123',
    });
    open.push(transport);
    await hello(transport);
    const result = await callTool(transport, 'echo', {});
    expect(result.text).toContain('key=[your saved key]');
  });
});
