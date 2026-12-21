/**
 * The performance budgets (T30c): start-up, the screen, and memory over long
 * chats. Run `npm run perf`; it fails when a budget is broken.
 */
import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import * as esbuild from 'esbuild';
import { JSDOM, VirtualConsole } from 'jsdom';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = promisify(execFile);
const node = async (args) => (await run(process.execPath, args)).stdout;
const median = (values) => [...values].sort((a, b) => a - b)[values.length >> 1];
const MB = 1024 * 1024;

async function activation() {
  const args = [
    join(root, 'scripts', 'perf-activate.mjs'),
    join(root, 'out', 'extension.js'),
    join(tmpdir(), 'karigar-perf-storage'),
  ];
  const times = [];
  for (let i = 0; i < 5; i++) {
    const took = Number(await node(args));
    // Nothing printed would read as 0 and pass.
    if (!(took > 0)) throw new Error('Activation was not timed.');
    times.push(took);
  }
  return median(times);
}

/** Waits until the page shows it, and fails if the page breaks instead. */
async function until(what, done, errors) {
  const before = performance.now();
  while (!done()) {
    if (errors.length) throw new Error(`The screen broke: ${errors[0]}`);
    if (performance.now() - before > 10_000) throw new Error(`Never drawn: ${what}`);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** The chat screen: until it can be typed in, then until a long chat is drawn. */
async function drawChat(script) {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (error) => errors.push(error.message));
  virtualConsole.on('error', (...parts) => errors.push(parts.join(' ')));
  const dom = new JSDOM('<body><div id="root">Loading Karigar…</div></body>', {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole,
  });
  const sent = [];
  dom.window.acquireVsCodeApi = () => ({
    postMessage: (message) => sent.push(message.type),
    getState: () => undefined,
    setState() {},
  });
  const send = (message) =>
    dom.window.eval(
      `window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(message)}}))`,
    );
  const page = dom.window.document;
  const rows = Array.from({ length: 600 }, (_, i) => ({
    kind: 'message',
    id: `m${i}`,
    role: i % 2 ? 'assistant' : 'user',
    text: `Row **${i}** with some \`code\`. `.repeat(8),
  }));
  rows.at(-1).text = 'The very last row.';

  let before = performance.now();
  dom.window.eval(script);
  await until('ready', () => sent.includes('ready'), errors);
  send({ type: 'state', items: [], running: false, model: 'perf-model' });
  await until('the message box', () => page.querySelector('textarea'), errors);
  const first = performance.now() - before;

  before = performance.now();
  send({ type: 'state', items: rows, running: false, model: 'perf-model' });
  const drawn = () => page.body.textContent.includes('The very last row.');
  await until('the long chat', drawn, errors);
  const long = performance.now() - before;
  dom.window.close();
  return { first, long };
}

async function memory() {
  const outfile = join(root, 'out', 'perf', 'memory.cjs');
  await esbuild.build({
    entryPoints: [join(root, 'test', 'perf', 'memory.ts')],
    outfile,
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'node20',
    loader: { '.md': 'text' },
    logLevel: 'warning',
  });
  return JSON.parse(await node(['--expose-gc', outfile]));
}

const script = await readFile(join(root, 'out', 'webview', 'main.js'), 'utf8');
const draws = [];
for (let i = 0; i < 3; i++) draws.push(await drawChat(script));
const chats = await memory();
const extension = await stat(join(root, 'out', 'extension.js'));

// [name, measured, budget, unit]
const results = [
  ['Load and activate the extension', await activation(), 200, 'ms'],
  ["Size of the extension's script", extension.size / 1024, 900, 'KB'],
  ["Size of the screen's script", Buffer.byteLength(script) / 1024, 600, 'KB'],
  ['Script start to a usable chat', median(draws.map((d) => d.first)), 500, 'ms'],
  ['Drawing a restored 600-row chat', median(draws.map((d) => d.long)), 3000, 'ms'],
  ['Memory per message, chat open', chats.openPerMessage / 1024, 50, 'KB'],
  [`Left after closing ${chats.messages} messages`, chats.leftAfterFirst / MB, 10, 'MB'],
  ['Added by doing it a second time', chats.leftAfterSecond / MB, 3, 'MB'],
  ['Parts of closed chats still alive', chats.kept.length, 0, ''],
];
let broken = 0;
for (const [name, measured, budget, unit] of results) {
  const ok = measured <= budget;
  if (!ok) broken++;
  console.log(
    `${ok ? 'ok  ' : 'OVER'} ${name.padEnd(36)} ${measured.toFixed(1).padStart(8)} ${unit}` +
      `  (budget ${budget} ${unit})`,
  );
}
console.log(`(${chats.shown} rows were on screen after ${chats.messages} messages)`);
if (chats.kept.length) console.log(`Still alive: ${chats.kept.join(', ')}`);
if (broken) process.exitCode = 1;
