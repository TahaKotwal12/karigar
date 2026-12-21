// Vitest crashes on Windows when the working folder starts with a lowercase drive
// letter (VS Code terminals often do), so start it with an uppercase one.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const cwd = process.cwd().replace(/^[a-z]:/, (drive) => drive.toUpperCase());
const vitest = join(cwd, 'node_modules', 'vitest', 'vitest.mjs');
const args = [vitest, ...process.argv.slice(2)];
const { status } = spawnSync(process.execPath, args, { cwd, stdio: 'inherit' });
process.exitCode = status ?? 1;
