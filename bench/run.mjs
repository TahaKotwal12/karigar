/**
 * Entry for `npm run bench`. The bench is TypeScript and uses the extension's own
 * core, so it is bundled with esbuild (as the extension is) and then run.
 */
import * as esbuild from 'esbuild';
import { rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const bench = dirname(fileURLToPath(import.meta.url));
// One file per run: a second run started meanwhile must not overwrite it half-read.
const outfile = join(bench, '..', 'out', 'bench', `cli-${process.pid}.cjs`);

await esbuild.build({
  entryPoints: [join(bench, 'cli.ts')],
  outfile,
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  loader: { '.md': 'text' },
  logLevel: 'warning',
});

const { main } = createRequire(import.meta.url)(outfile);
// The whole program is in memory now.
rmSync(outfile, { force: true });
process.exitCode = await main(process.argv.slice(2), bench);
