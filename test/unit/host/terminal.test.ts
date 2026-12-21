// Runs real "node" programs: no network, nothing written.
import { describe, expect, it, vi } from 'vitest';

const channel = vi.hoisted(() => ({ append: vi.fn(), dispose: vi.fn() }));
vi.mock('vscode', () => ({ window: { createOutputChannel: () => channel } }));

const { VsCodeTerminal } = await import('../../../src/host/terminal');

const env = { ...process.env } as Record<string, string>;
const run = (command: string, extra: { timeoutMs?: number; signal?: AbortSignal } = {}) =>
  new VsCodeTerminal().run({
    command,
    cwd: process.cwd(),
    env,
    timeoutMs: 20_000,
    ...extra,
  });

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** A program that starts a second one, prints its id, then never ends. */
const FOREVER =
  `node -e "const c=require('child_process').spawn(process.execPath,` +
  `['-e','setInterval(()=>{},1000)']);console.log(c.pid);setInterval(()=>{},1000)"`;

const gone = async (output: string) => {
  const pid = Number(/\d+/.exec(output)?.[0]);
  expect(pid).toBeGreaterThan(0);
  await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 5000 });
};

describe('VsCodeTerminal', () => {
  it('captures both streams and the exit code, and mirrors them', async () => {
    const seen: string[] = [];
    const result = await new VsCodeTerminal().run({
      command: `node -e "console.log('out');console.error('err');process.exit(3)"`,
      cwd: process.cwd(),
      env,
      timeoutMs: 20_000,
      onOutput: (chunk) => seen.push(chunk),
    });
    expect(result).toMatchObject({ exitCode: 3, timedOut: false, aborted: false });
    expect(result.output).toContain('out');
    expect(result.output).toContain('err');
    expect(seen.join('')).toContain('out');
    const mirrored = channel.append.mock.calls.join('');
    expect(mirrored).toContain('node -e');
    expect(mirrored).toContain('out');
  });

  it('gives the program only the environment it is handed', async () => {
    process.env.KARIGAR_TEST_LEAK = 'leaked';
    const result = await run(`node -e "console.log(process.env.KARIGAR_TEST_LEAK)"`);
    delete process.env.KARIGAR_TEST_LEAK;
    expect(result.output).toContain('undefined');
  });

  it('kills the whole family when time runs out', async () => {
    const result = await run(FOREVER, { timeoutMs: 3000 });
    expect(result).toMatchObject({ timedOut: true, exitCode: null });
    await gone(result.output);
  });

  it('kills the whole family when the task is stopped', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 3000);
    const result = await run(FOREVER, { signal: controller.signal });
    expect(result).toMatchObject({ aborted: true, exitCode: null });
    await gone(result.output);
  });

  it('hides a secret that arrives in two pieces', async () => {
    channel.append.mockClear();
    await run(
      `node -e "process.stdout.write('sk-abcdefghij');setTimeout(()=>console.log('klmnopqrstuv'),300)"`,
    );
    const mirrored = channel.append.mock.calls.slice(1).join('');
    expect(mirrored).toContain('[redacted]');
    expect(mirrored).not.toContain('klmnop');
  });

  it('does not leave a background program behind', async () => {
    const result = await run(
      `node -e "const c=require('child_process').spawn(process.execPath,` +
        `['-e','setInterval(()=>{},1000)'],{stdio:'inherit'});console.log(c.pid);c.unref()"`,
    );
    await gone(result.output);
  });

  it('stops what is running when disposed', async () => {
    const terminal = new VsCodeTerminal();
    const call = terminal.run({
      command: FOREVER,
      cwd: process.cwd(),
      env,
      timeoutMs: 15_000,
    });
    setTimeout(() => terminal.dispose(), 3000);
    await gone((await call).output);
  });

  it('does not start when already stopped', async () => {
    const result = await run('node -e "console.log(1)"', { signal: AbortSignal.abort() });
    expect(result).toMatchObject({ aborted: true, output: '' });
  });

  it('keeps only the end of very long output', async () => {
    const result = await run(`node -e "process.stdout.write('a'.repeat(500000)+'END')"`);
    expect(result.output.length).toBeLessThanOrEqual(200_000);
    expect(result.output.endsWith('END')).toBe(true);
  });
});
