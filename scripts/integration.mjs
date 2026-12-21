/**
 * `npm run test:integration`: downloads VS Code (once, into .vscode-test/), builds
 * the extension and the tests, and runs them on a throwaway copy of a folder.
 */
import { runTests } from '@vscode/test-electron';
import * as esbuild from 'esbuild';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tests = join(root, 'out', 'integration', 'index.js');

// A terminal inside VS Code sets these: the test copy would start as plain Node, or
// talk to the VS Code you are working in.
for (const name of Object.keys(process.env)) {
  if (name === 'ELECTRON_RUN_AS_NODE' || name.startsWith('VSCODE_')) {
    delete process.env[name];
  }
}

await esbuild.build({
  entryPoints: [join(root, 'test', 'integration', 'index.ts')],
  outfile: tests,
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  external: ['vscode'],
  logLevel: 'warning',
});

// The oldest VS Code the extension says it supports.
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const version = manifest.engines.vscode.replace(/^[^\d]*/, '');

const workspace = await mkdtemp(join(tmpdir(), 'karigar-itest-'));
const profile = await mkdtemp(join(tmpdir(), 'karigar-iprof-'));
await writeFile(join(workspace, 'README.md'), '# A folder for the integration tests\n');
const log = join(profile, 'results.log');
// The test copy of VS Code should not phone home or update itself.
await mkdir(join(profile, 'User'));
await writeFile(
  join(profile, 'User', 'settings.json'),
  JSON.stringify({
    'telemetry.telemetryLevel': 'off',
    'update.mode': 'none',
    'extensions.autoUpdate': false,
    'extensions.autoCheckUpdates': false,
  }),
);

try {
  await runTests({
    version,
    extensionDevelopmentPath: root,
    extensionTestsPath: tests,
    extensionTestsEnv: { KARIGAR_ITEST_LOG: log },
    launchArgs: [
      workspace,
      '--disable-extensions',
      '--disable-workspace-trust',
      // Fresh settings each time; a short path, which Linux needs.
      `--user-data-dir=${profile}`,
    ],
  });
} catch (error) {
  console.error(String(error));
  process.exitCode = 1;
} finally {
  const results = await readFile(log, 'utf8').catch(() => '');
  console.log(`\n${results || 'The tests did not report anything.'}`);
  // VS Code ending quietly without a report must not count as success.
  // "3 of 5" and "0 of 0" are not success either.
  if (!/^([1-9]\d*) of \1 integration tests passed$/m.test(results)) process.exitCode = 1;
  const gone = { recursive: true, force: true, maxRetries: 5 };
  for (const folder of [workspace, profile]) await rm(folder, gone).catch(() => {});
}
