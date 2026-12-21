import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Built from pieces so this file does not trip the scanner itself.
const filler = 'Zq7Rt2Wm5Y'.repeat(8);
const planted = (prefix: string, n: number) => prefix + filler.slice(0, n);

function scan(text: string, accepted?: string) {
  const run = spawnSync(process.execPath, ['scripts/scan-secrets.mjs', '--stdin'], {
    input: text,
    env: { ...process.env, ...(accepted && { SCAN_ACCEPTED: accepted }) },
    encoding: 'utf8',
  });
  return { code: run.status, out: run.stdout + run.stderr };
}

const inCommit = (line: string) => `@@commit abc1234\n+++ b/src/x.ts\n+${line}\n`;

describe('secret scan script', () => {
  it.each([
    ['an sk- key', planted('sk-', 40)],
    ['a Google key', planted('AIza', 35)],
    ['a Groq key', planted('gsk_', 40)],
    ['a GitHub token', planted('ghp_', 36)],
    ['an AWS id', 'AKIA' + 'QWERTY1234ZXCVBN'],
    ['a private key', '-----BEGIN RSA ' + 'PRIVATE KEY-----'],
    ['a quoted password', `password = "${planted('', 24)}"`],
  ])('fails on %s and names the place without printing it', (_name, secret) => {
    const { code, out } = scan(inCommit(`const a = '${secret}';`));

    expect(code).toBe(1);
    expect(out).toContain('abc1234 src/x.ts');
    expect(out).not.toContain(secret);
  });

  it('never accepts a private key header, even if it is listed', () => {
    const header = '-----BEGIN ' + 'PRIVATE KEY';
    const folder = mkdtempSync(join(tmpdir(), 'karigar-scan-'));
    const list = join(folder, 'accepted.txt');
    const print = createHash('sha256').update(header).digest('hex');
    writeFileSync(list, `${print}  test/x.ts\n`);

    const { code } = scan(inCommit(`${header}-----`), list);
    rmSync(folder, { recursive: true });

    expect(code).toBe(1);
  });

  it('does not print a key that is part of a file name', () => {
    const key = planted('sk-', 40);
    const { code, out } = scan(`@@commit abc1234\n+++ b/notes-${key}.txt\n+${key}\n`);

    expect(code).toBe(1);
    expect(out).not.toContain(key);
  });

  it('passes ordinary code', () => {
    const { code, out } = scan(inCommit('const token = await secrets.get(name);'));

    expect(code).toBe(0);
    expect(out).toContain('No new secret-shaped text');
  });

  it('refuses to report success when it was given nothing to read', () => {
    expect(scan('').code).toBe(2);
  });

  it('does not keep any accepted value in readable form', () => {
    const lines = readFileSync('scripts/scan-secrets-accepted.txt', 'utf8')
      .split(/\r?\n/)
      .filter((line) => line && !line.startsWith('#'));
    const empty = createHash('sha256').update('').digest('hex');

    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).toMatch(/^[0-9a-f]{64} {2}test\//);
      expect(line).not.toContain(empty);
    }
  });
});
