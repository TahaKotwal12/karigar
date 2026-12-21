/**
 * Looks for secret-shaped text in every commit of this repository: `npm run scan:secrets`.
 * It prints where a hit is and a fingerprint, never the value itself. Made-up values
 * used by tests are listed by fingerprint in scan-secrets-accepted.txt.
 * It finds shapes and quoted values only: not `NAME=value` without quotes, not UTF-16
 * files, not tag messages (docs/LIMITATIONS.md).
 * `--stdin` reads text to scan from standard input instead of git (used by the test).
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHAPES = [
  ['private key', /-----BEGIN [A-Z ]{0,40}PRIVATE KEY/g],
  ['sk- key', /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g],
  ['payment key', /\b(sk|rk)_(live|test)_[A-Za-z0-9]{16,}/g],
  ['Google key', /\bAIza[0-9A-Za-z_-]{35}/g],
  ['Google token', /\b(AQ|ya29)\.[0-9A-Za-z_-]{20,}/g],
  [
    'provider key',
    /\b(gsk_|xai-|csk-|fw_|hf_|npm_|glpat-|nvapi-|pplx-|r8_|tgp_v1_)[A-Za-z0-9_-]{20,}/g,
  ],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/g],
  ['AWS id', /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['GitHub token', /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{22,})/g],
  ['web token', /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g],
  [
    'quoted secret',
    /(api[_-]?key|secret|password|token)["']?\s*[:=]\s*["'][A-Za-z0-9+/_.-]{20,}["']/gi,
  ],
];

const here = dirname(fileURLToPath(import.meta.url));

/** Every private key starts the same way, so accepting one would accept them all. */
const NEVER_ACCEPTED = 'private key';

function accepted() {
  const list = process.env.SCAN_ACCEPTED ?? join(here, 'scan-secrets-accepted.txt');
  const text = readFileSync(list, 'utf8');
  return new Set(
    text
      .split(/\r?\n/)
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => line.split(/\s+/)[0]),
  );
}

function git(args) {
  const run = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  if (run.status !== 0) throw new Error(`git ${args[0]} failed: ${run.stderr}`);
  return run.stdout;
}

/** Every added or removed line of every commit, plus the commit messages. */
function history() {
  if (git(['rev-parse', '--is-shallow-repository']).trim() === 'true') {
    throw new Error('This clone is shallow: fetch the full history first.');
  }
  return git([
    'log',
    '--all',
    '-p',
    '--diff-merges=separate',
    '--no-color',
    '--text',
    '--format=@@commit %h%n%B',
  ]);
}

function find(text) {
  const hits = new Map();
  let commit = '?';
  let file = '(commit message)';
  for (const line of text.split('\n')) {
    if (line.startsWith('@@commit ')) {
      commit = line.slice(9).trim();
      file = '(commit message)';
    } else if (line.startsWith('diff --git ')) {
      file = line.slice(line.lastIndexOf(' b/') + 3);
    } else if (line.startsWith('+++ b/')) {
      file = line.slice(6);
    }
    for (const [name, shape] of SHAPES) {
      for (const [value] of line.matchAll(shape)) {
        const print = createHash('sha256').update(value).digest('hex');
        hits.set(`${print} ${file}`, { print, file, commit, name });
      }
    }
  }
  return [...hits.values()];
}

/** A file name can hold a key too: black it out before printing. */
const mask = (place) =>
  SHAPES.reduce((text, [, shape]) => text.replace(shape, '[hidden]'), place);

function main() {
  const text = process.argv.includes('--stdin') ? readFileSync(0, 'utf8') : history();
  if (!text.trim()) throw new Error('Nothing to scan.');
  const known = accepted();
  const found = find(text);
  const fresh = found.filter(
    (hit) => hit.name === NEVER_ACCEPTED || !known.has(hit.print),
  );
  for (const hit of fresh) {
    const place = mask(`${hit.commit} ${hit.file}`);
    console.log(`${place}: ${hit.name} (fingerprint ${hit.print})`);
  }
  const lines = text.split('\n').length;
  console.log(
    fresh.length
      ? `${fresh.length} new secret-shaped value(s). Check each one by hand.`
      : `No new secret-shaped text in ${lines} lines (${found.length} accepted test hits).`,
  );
  return fresh.length ? 1 : 0;
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(`Scan not done: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 2;
}
