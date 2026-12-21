/** `npm run bench`: reads the options, runs the tasks, prints and saves the results. */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { parseProviderProfile } from '../src/core/config';
import { createConnector } from '../src/core/providers/connect';
import { PRESETS } from '../src/core/providers/presets';
import type { LLMProvider } from '../src/core/providers/types';
import { selectStrategy } from '../src/core/toolcalls/select';
import { scriptedModel, scriptedPipeline } from './fake';
import { readRuns, writePage } from './page';
import { table } from './report';
import { runTask, type TaskResult } from './runTask';
import { BenchError, loadTasks, nodeCanRun, type BenchTask } from './task';
import { karigarVersion } from './version';

const KEY_NAME = 'KARIGAR_BENCH_API_KEY';
const USAGE = `Usage: npm run bench -- --provider P --model M [--mode act|pipeline] [--tools auto|native|xml] [--task id] [--base-url URL]
       npm run bench -- --fake [--mode act|pipeline] [--task id]
       npm run bench -- --page
A key, if the provider needs one, is read from the ${KEY_NAME} environment variable.`;

function options(argv: string[]) {
  const text = { type: 'string' } as const;
  const flag = { type: 'boolean', default: false } as const;
  try {
    return parseArgs({
      args: argv,
      options: {
        provider: text,
        model: text,
        mode: { type: 'string', default: 'act' },
        task: text,
        tools: { type: 'string', default: 'auto' },
        'base-url': text,
        out: text,
        fake: flag,
        page: flag,
        keep: flag,
      },
    }).values;
  } catch (error) {
    throw new BenchError(`${(error as Error).message}\n${USAGE}`);
  }
}

type Options = ReturnType<typeof options>;

type Mode = 'act' | 'pipeline';

interface Model {
  provider: string;
  model: string;
  baseUrl?: string;
  connect(task: BenchTask, mode: Mode): Promise<LLMProvider>;
}

/**
 * Takes the key out of this program's environment, so commands do not inherit it.
 * It does not make the key unreachable to code running as the same user.
 */
async function realModel(args: Options, env: NodeJS.ProcessEnv): Promise<Model> {
  const { provider: id, model } = args;
  if (!id) throw new BenchError(`Give --provider (or --fake).\n${USAGE}`);
  const preset = PRESETS.find((p) => p.id === id);
  if (!preset) {
    const known = PRESETS.map((p) => p.id).join(', ');
    throw new BenchError(`Unknown provider "${id}". Known: ${known}.`);
  }
  if (!model) throw new BenchError(`Give --model.\n${USAGE}`);
  const key = env[KEY_NAME];
  delete env[KEY_NAME];
  if (preset.authStyle !== 'none' && !key) {
    throw new BenchError(`${preset.label} needs a key: set ${KEY_NAME} first.`);
  }
  const profile = parseProviderProfile({
    id,
    presetId: id,
    defaultModel: model,
    ...(args['base-url'] && { baseUrl: args['base-url'] }),
  });
  if (!profile?.baseUrl) throw new BenchError('Give a valid --base-url.');
  const secrets = {
    get: async () => key,
    store: async () => {},
    delete: async () => {},
  };
  // Connected the way the extension does it, so the score is what a user would get.
  const made = await createConnector(secrets)(profile, { model });
  return { provider: id, model, baseUrl: profile.baseUrl, connect: async () => made };
}

const fakeModel: Model = {
  provider: 'fake',
  model: 'fake',
  connect: async (task, mode) =>
    mode === 'act' ? scriptedModel(task) : scriptedPipeline(task),
};

function pick(tasks: BenchTask[], id: string | undefined): BenchTask[] {
  if (!id) return tasks;
  const found = tasks.filter((task) => task.id === id);
  if (found.length) return found;
  const known = tasks.map((task) => task.id).join(', ');
  throw new BenchError(`No task called "${id}". Tasks: ${known}.`);
}

const safeName = (text: string) => text.replace(/[^A-Za-z0-9._-]+/g, '_');

/** `root` is the bench folder. Returns the process exit code. */
export async function main(argv: string[], root: string): Promise<number> {
  try {
    const args = options(argv);
    const { mode } = args;
    if (mode !== 'act' && mode !== 'pipeline') {
      throw new BenchError(`--mode is act or pipeline.\n${USAGE}`);
    }
    const { tools } = args;
    if (tools !== 'auto' && tools !== 'native' && tools !== 'xml') {
      throw new BenchError(`--tools is auto, native or xml.\n${USAGE}`);
    }
    // It calls tools natively only: every task would fail and look like a bug.
    if (args.fake && tools === 'xml') {
      throw new BenchError('The scripted model of --fake cannot be asked in xml.');
    }
    const all = loadTasks(join(root, 'tasks'));
    const page = () =>
      writePage(join(root, 'results'), all, join(root, '..', 'docs', 'BENCH_RESULTS.md'));
    // The page covers the bench's own results folder, not an --out one.
    const onPage = !args.fake && !args.out;
    if (args.page) {
      await page();
      console.log('Rewrote docs/BENCH_RESULTS.md');
      return 0;
    }
    const tasks = pick(all, args.task);
    // Found out before any model is used, not halfway through a run.
    if (!tasks.every((task) => nodeCanRun(task))) {
      throw new BenchError('TypeScript tasks need Node 22.6 or newer (or use --task).');
    }
    // A broken old result file must stop the run before it spends any model use.
    if (onPage) readRuns(join(root, 'results'));
    const chosen = args.fake ? fakeModel : await realModel(args, process.env);
    const folder = args.out ?? join(root, 'results');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const suffix = args.fake ? '.local.json' : '.json';
    const name = `${stamp}-${chosen.provider}-${safeName(chosen.model)}-${mode}${suffix}`;
    await mkdir(folder, { recursive: true });
    // Read at the start: this is the code that was just built and is running.
    const version = await karigarVersion(join(root, '..'));

    const results: TaskResult[] = [];
    for (const task of tasks) {
      console.log(`Running ${task.id} ...`);
      const provider = await chosen.connect(task, mode);
      // What "auto" comes to is saved, not the word "auto".
      const way = selectStrategy(tools, provider.capabilities(chosen.model)).kind;
      const result = await runTask(task, {
        provider,
        model: chosen.model,
        mode,
        tools: way,
        ...(chosen.baseUrl && { baseUrl: chosen.baseUrl }),
        keep: args.keep,
        repo: join(root, '..'),
      });
      results.push(result);
      if (args.keep) console.log(`  folder kept: ${result.workspace}`);
      // Saved after every task, so a stopped run keeps what it has.
      const saved = { date: stamp, provider: chosen.provider, model: chosen.model };
      // The temp folder's path holds the user's name, so it is not saved.
      const shared = results.map((r) => ({ ...r, workspace: undefined }));
      const about = { ...saved, mode, tools: way, version, taskCount: all.length };
      const run = { ...about, results: shared };
      await writeFile(join(folder, name), `${JSON.stringify(run, null, 2)}\n`);
      // The result is saved already: a page problem must not end the run.
      if (onPage) {
        await page().catch((error: unknown) => {
          console.error(`Page not updated (try --page later): ${String(error)}`);
        });
      }
    }
    console.log(`\n${table(results)}\n\nSaved: ${join(folder, name)}`);
    // With the scripted solution a failure means the harness is broken.
    return args.fake && results.some((r) => !r.passed) ? 1 : 0;
  } catch (error) {
    if (!(error instanceof BenchError)) throw error;
    console.error(error.message);
    return 2;
  }
}
