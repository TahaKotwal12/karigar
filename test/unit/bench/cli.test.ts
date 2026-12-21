import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const out = mkdtempSync(join(tmpdir(), 'karigar-bench-out-'));
afterAll(() => rmSync(out, { recursive: true, force: true }));

function bench(...args: string[]) {
  const env = { ...process.env };
  delete env.KARIGAR_BENCH_API_KEY;
  const run = spawnSync(process.execPath, ['bench/run.mjs', ...args], {
    encoding: 'utf8',
    env,
  });
  return { code: run.status, text: run.stdout + run.stderr };
}

describe('npm run bench', () => {
  it('runs the scripted solution, prints a table and writes a result file', () => {
    const { code, text } = bench('--fake', '--task', 'py-add-function', '--out', out);

    expect(code).toBe(0);
    expect(text).toMatch(/py-add-function\s+PASS/);
    expect(text).toContain('1 of 1 passed');
    const [name] = readdirSync(out);
    expect(name).toMatch(/-fake-fake-act\.local\.json$/);
    const saved: unknown = JSON.parse(readFileSync(join(out, name as string), 'utf8'));
    expect(saved).toMatchObject({
      provider: 'fake',
      mode: 'act',
      // The scripted model can call tools itself, so "auto" picks that way.
      tools: 'native',
      version: expect.stringMatching(/^[0-9a-f]{7,}(\+changes)?$/),
      results: [{ task: 'py-add-function', passed: true }],
    });
    // The temp folder's path holds the user's name: it is not published.
    expect(JSON.stringify(saved)).not.toContain('karigar-bench-');
    expect(JSON.stringify(saved)).not.toContain('workspace');
  });

  it('runs a scripted team in pipeline mode', () => {
    const where = join(out, 'pipeline');
    const args = ['--fake', '--mode', 'pipeline', '--task', 'py-add-function'];
    const { code, text } = bench(...args, '--out', where);

    expect(code).toBe(0);
    expect(text).toMatch(/py-add-function\s+PASS\s+completed VERIFIED/);
    expect(readdirSync(where)[0]).toMatch(/-fake-fake-pipeline\.local\.json$/);
  });

  // 32 starts, each with its own build: slow machines need longer than the default.
  it('can be started several times at once', { timeout: 120_000 }, async () => {
    const start = () =>
      new Promise<number | null>((resolve) => {
        const args = ['bench/run.mjs', '--fake', '--task', 'nope'];
        spawn(process.execPath, args, { stdio: 'ignore' }).on('close', resolve);
      });

    for (let round = 0; round < 4; round++) {
      const codes = await Promise.all(Array.from({ length: 8 }, start));

      // 2 is the answer to a wrong task name; 1 would be a program that crashed.
      expect(codes).toEqual(Array.from({ length: 8 }, () => 2));
    }
  });

  it.each([
    [[], /--provider/],
    [['--provider', 'nope', '--model', 'm'], /Unknown provider "nope"/],
    [['--provider', 'groq'], /--model/],
    [['--provider', 'groq', '--model', 'm'], /KARIGAR_BENCH_API_KEY/],
    [['--fake', '--task', 'nope'], /No task called "nope"/],
    [['--fake', '--mode', 'wat'], /act or pipeline/],
    [['--fake', '--tools', 'wat'], /auto, native or xml/],
    [['--fake', '--tools', 'xml'], /scripted model/],
    [['--fake', '--wat'], /wat/],
  ])('explains what is wrong with %j', (args, message) => {
    const { code, text } = bench(...args);

    expect(code).toBe(2);
    expect(text).toMatch(message);
  });
});
