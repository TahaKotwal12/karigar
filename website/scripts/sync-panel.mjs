// Copies Karigar's real panel into the website, for the live demo.
// Run `npm run build` in the main folder first, then `npm run sync` here.
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const site = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const from = resolve(site, '..', 'out', 'webview');
const to = join(site, 'public', 'panel');
mkdirSync(to, { recursive: true });
for (const file of ['main.js', 'main.css'])
  copyFileSync(join(from, file), join(to, file));
console.log('The live demo now uses the latest panel.');
