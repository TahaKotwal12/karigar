// For testing by hand: turns a bench task into a normal project folder, and later scores it.
//   node scripts/practice-folder.mjs ts-add-feature <new folder>
//   node scripts/practice-folder.mjs --score ts-add-feature <that folder>
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const tasksFolder = fileURLToPath(new URL('../bench/tasks/', import.meta.url));
const names = readdirSync(tasksFolder)
  .filter((name) => name.startsWith('ts-'))
  .map((name) => name.replace('.json', ''));

function stop(message) {
  console.error(message);
  process.exit(1);
}

function write(folder, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
}

function create(task, folder) {
  if (existsSync(folder) && readdirSync(folder).length > 0)
    stop(`${folder} is not empty. Choose a new folder.`);
  write(folder, task.files);
  const manifest = JSON.parse(task.files['package.json']);
  manifest.scripts = { test: task.testCommand };
  writeFileSync(join(folder, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(
    `Project written to ${folder}\n\nThe request for Pipeline mode:\n\n${task.prompt}`,
  );
}

/** Works on a copy, with the task's own tests put back, so your folder is never changed. */
function score(task, folder) {
  if (!existsSync(join(folder, 'package.json')))
    stop(`No project found in ${folder}. Check the path.`);
  const copy = mkdtempSync(join(tmpdir(), 'karigar-score-'));
  let output = '';
  try {
    cpSync(folder, copy, {
      recursive: true,
      filter: (path) =>
        !['node_modules', '.git'].includes(basename(path)) &&
        !/\.test\.[cm]?[jt]s$/.test(path),
    });
    const tests = Object.entries(task.files).filter(([path]) => path.includes('.test.'));
    write(copy, { ...Object.fromEntries(tests), ...task.hiddenTests });
    output = execSync(task.testCommand, {
      cwd: copy,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 120_000,
    });
  } catch (error) {
    output = `${error.stdout ?? ''}${error.stderr ?? error.message}`;
    output += '\n(the test command failed)';
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
  const passed = Number(/^\S+ pass (\d+)/m.exec(output)?.[1] ?? 0);
  const good = !output.endsWith('(the test command failed)') && passed >= task.testCount;
  console.log(output);
  console.log(
    `RESULT: ${good ? 'PASS' : 'FAIL'} (${passed} of ${task.testCount} tests passed)`,
  );
  process.exitCode = good ? 0 : 1;
}

const args = process.argv.slice(2);
const scoring = args[0] === '--score';
const [id, target] = scoring ? args.slice(1) : args;
if (!names.includes(id) || !target)
  stop(
    `Usage: practice-folder.mjs [--score] <task> <folder>\nTasks: ${names.join(', ')}`,
  );

const task = JSON.parse(readFileSync(join(tasksFolder, `${id}.json`), 'utf8'));
(scoring ? score : create)(task, resolve(target));
