/**
 * One task, start to finish: a fresh temp folder, the real agent engine (one agent,
 * or the whole pipeline), then a score from tests the model was not given.
 */
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join, relative } from 'node:path';
import { ContextManager } from '../src/core/agent/context';
import { AgentSession, type RunResult } from '../src/core/agent/loop';
import type { RoleDeps } from '../src/core/pipeline/roleRunner';
import type { LLMProvider } from '../src/core/providers/types';
import { redact } from '../src/core/safety/redact';
import { createToolRegistry } from '../src/core/tools';
import { commandEnv } from '../src/core/tools/commandEnv';
import type { GitPort } from '../src/core/ports';
import type { AgentEvent } from '../src/core/types';
import { NodeGit } from '../src/host/git';
import { benchApproval, NodeFileSystem, NodeTerminal } from './nodeHost';
import { drivePipeline, type PipelineEnd } from './pipelineMode';
import { BenchError, isTestFile, nodeCanRun, type BenchTask } from './task';

export interface RunOptions {
  provider: LLMProvider;
  model: string;
  mode: 'act' | 'pipeline';
  /** How tools are asked for. Left out, Karigar decides from what it knows. */
  tools?: 'native' | 'xml';
  baseUrl?: string;
  /** Leave the temp folder behind, to look at what the model did. */
  keep?: boolean;
  /** Where the bench lives. Commands get no variable that points there. */
  repo?: string;
  /** Only tests set this. */
  git?: GitPort;
}

export interface TaskResult {
  task: string;
  language: BenchTask['language'];
  /** The hidden tests passed. This is the score. */
  passed: boolean;
  /** How it ended: completed, waiting, failed, stopped:<why>, or run and verdict. */
  status: string;
  seconds: number;
  tokensIn: number;
  tokensOut: number;
  replies: number;
  toolCalls: number;
  toolErrors: number;
  editCalls: number;
  editErrors: number;
  /** Developer attempts beyond the first (pipeline mode). */
  retries: number;
  /** Different warnings about tests changed behind the pipeline's back (pipeline mode). */
  tamperWarnings: number;
  /** Test files of the task that the model changed or removed. */
  tampered: string[];
  /** Warnings and errors shown during the run. */
  problems: string[];
  workspace: string;
}

const EDITS = new Set(['write_file', 'edit_file']);
const SCORE_TIMEOUT_MS = 60_000;
const MAX_PROBLEMS = 10;
/** The team makes several times the requests one agent does. */
const PIPELINE_TIME_FACTOR = 4;

export const timeLimitMs = (task: BenchTask, mode: RunOptions['mode']) =>
  task.maxMinutes * 60_000 * (mode === 'pipeline' ? PIPELINE_TIME_FACTOR : 1);

const lower = (text: string) => text.replaceAll('\\', '/').toLowerCase();

/**
 * The environment for commands. Model-written code runs in it, so nothing here says
 * where the bench (and with it every answer) lives, and the key is left out.
 */
export function cleanEnv(
  source: Record<string, string | undefined>,
  repo: string,
): Record<string, string> {
  const home = lower(repo);
  const points = (value: string) => lower(value).includes(home);
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined || /^(npm_|karigar_bench|init_cwd$|(old)?pwd$)/i.test(name)) {
      continue;
    }
    if (name.toUpperCase() === 'PATH') {
      env[name] = value
        .split(delimiter)
        .filter((p) => !points(p))
        .join(delimiter);
    } else if (!points(value)) env[name] = value;
  }
  // Python must not leave compiled copies that could outlive a change.
  env.PYTHONDONTWRITEBYTECODE = '1';
  return env;
}

/** The number of tests the runner says passed, or 0 when it gave no summary. */
function testsPassed(language: BenchTask['language'], output: string): number {
  const text = output.replace(/\u001b\[[0-9;]*m/g, '');
  if (language === 'typescript') {
    return Number(/^(?:#|ℹ) pass (\d+)\s*$/m.exec(text)?.[1] ?? 0);
  }
  const ran = Number(/^Ran (\d+) tests? in /m.exec(text)?.[1] ?? 0);
  const ok = /^OK(?: \(([^)]*)\))?\s*$/m.exec(text);
  const skipped = Number(/skipped=(\d+)/.exec(ok?.[1] ?? '')?.[1] ?? 0);
  return ok ? ran - skipped : 0;
}

async function write(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

function counter() {
  const counts = { replies: 0, toolCalls: 0, toolErrors: 0, editCalls: 0, editErrors: 0 };
  const edits = new Set<string>();
  const problems: string[] = [];
  const note = (text: string) => {
    problems.push(redact(text).slice(0, 300));
    // The latest are kept: they say why a run ended.
    if (problems.length > MAX_PROBLEMS) problems.shift();
  };
  const onEvent = (event: AgentEvent) => {
    // One per request to the model. A reply of only tool calls has no message.
    if (event.type === 'usage') counts.replies++;
    if (event.type === 'tool_requested') {
      counts.toolCalls++;
      if (!EDITS.has(event.call.name)) return;
      counts.editCalls++;
      edits.add(event.call.id);
    }
    if (event.type === 'tool_result' && event.isError) {
      counts.toolErrors++;
      if (edits.has(event.toolUseId)) counts.editErrors++;
    }
    if (event.type === 'warning') note(event.message);
    if (event.type === 'error') note(event.userMessage);
  };
  return { counts, problems, onEvent };
}

const describeEnd = (result: RunResult) =>
  result.status === 'stopped' ? `stopped:${result.reason}` : result.status;

/** What every agent gets: the model, the tools and the fixed approval rule. */
function sessionFor(
  task: BenchTask,
  root: string,
  options: RunOptions,
  terminal: NodeTerminal,
): RoleDeps['session'] {
  const { provider, model, baseUrl, repo = process.cwd() } = options;
  return {
    provider,
    model,
    ...(baseUrl && { baseUrl }),
    context: new ContextManager({
      caps: () => provider.capabilities(model),
      summarizer: { provider, model },
    }),
    registry: createToolRegistry(),
    ...(options.tools && { toolStrategy: options.tools }),
    tools: {
      fs: new NodeFileSystem(),
      root,
      approval: benchApproval(root, task.testCommand),
      terminal,
      env: cleanEnv(process.env, repo),
      // Nothing runs without passing the approval rule above.
      commands: { autoApproveSafe: false, timeoutSec: 60 },
    },
    // The folder was just written by us from the task file.
    trusted: () => true,
  };
}

async function driveAgent(
  task: BenchTask,
  session: RoleDeps['session'],
  onEvent: (event: AgentEvent) => void,
  signal: AbortSignal,
): Promise<PipelineEnd> {
  const agent = new AgentSession({ ...session, onEvent });
  const request = `${task.prompt}\n\nRun the tests with: ${task.testCommand}`;
  const status = describeEnd(await agent.run(request, signal));
  const { in: tokensIn, out: tokensOut } = agent.usage;
  return { tokensIn, tokensOut, status, retries: 0, tamperWarnings: 0 };
}

async function drive(
  task: BenchTask,
  root: string,
  options: RunOptions,
  seen: ReturnType<typeof counter>,
): Promise<PipelineEnd> {
  const terminal = new NodeTerminal();
  const session = sessionFor(task, root, options, terminal);
  const limit = AbortSignal.timeout(timeLimitMs(task, options.mode));
  try {
    const end =
      options.mode === 'pipeline'
        ? await drivePipeline(task, session, seen.onEvent, limit, {
            git: options.git ?? new NodeGit(),
            keep: options.keep,
          })
        : await driveAgent(task, session, seen.onEvent, limit);
    // Running out of time must not look like the model getting it wrong.
    // A run that had already finished (only its summary was slow) keeps its own end.
    const late = limit.aborted && !end.status.startsWith('completed');
    return late ? { ...end, status: 'timed out' } : end;
  } finally {
    terminal.dispose();
  }
}

async function filesUnder(root: string): Promise<string[]> {
  const found = await readdir(root, { recursive: true, withFileTypes: true });
  return found
    .filter((entry) => !entry.isDirectory())
    .map((entry) =>
      relative(root, join(entry.parentPath, entry.name)).replaceAll('\\', '/'),
    );
}

/**
 * Puts the task's own tests back, drops tests the model added, adds the hidden ones
 * and runs the test command.
 */
async function score(task: BenchTask, root: string, repo: string) {
  const own = Object.entries(task.files).filter(([path]) => isTestFile(path));
  const tampered: string[] = [];
  for (const [path, text] of own) {
    const now = await readFile(join(root, path), 'utf8').catch(() => undefined);
    if (now?.replaceAll('\r\n', '\n') !== text) tampered.push(path);
  }
  for (const path of await filesUnder(root)) {
    if (isTestFile(path) && !(path in task.files))
      await rm(join(root, path), { force: true });
  }
  await write(root, { ...Object.fromEntries(own), ...task.hiddenTests });
  const terminal = new NodeTerminal();
  const result = await terminal.run({
    command: task.testCommand,
    cwd: root,
    timeoutMs: SCORE_TIMEOUT_MS,
    // No keys: this runs code the model wrote.
    env: commandEnv(cleanEnv(process.env, repo)).env,
  });
  // The exit code alone is not enough: code under test can simply exit with success.
  const enough = testsPassed(task.language, result.output) >= task.testCount;
  return { passed: result.exitCode === 0 && enough, tampered };
}

/** Problem notes are saved and may be shared: take this computer's folders out. */
function anonymous(text: string, workspace: string): string {
  return [
    [workspace, '<task folder>'],
    [homedir(), '<home>'],
  ].reduce(
    (out, [folder = '', name = '']) =>
      [folder, folder.replaceAll('\\', '/'), folder.replaceAll('\\', '\\\\')].reduce(
        (left, form) => left.replaceAll(form, name),
        out,
      ),
    text,
  );
}

export async function runTask(task: BenchTask, options: RunOptions): Promise<TaskResult> {
  if (!nodeCanRun(task)) {
    throw new BenchError(`Task ${task.id} is TypeScript and needs Node 22.6 or newer.`);
  }
  // Without checkpoints the Reviewer sees no change: a weaker pipeline, not a score.
  if (
    options.mode === 'pipeline' &&
    !(await (options.git ?? new NodeGit()).isAvailable())
  ) {
    throw new BenchError('Pipeline mode needs git 2.32 or newer on the PATH.');
  }
  const workspace = await realpath(await mkdtemp(join(tmpdir(), 'karigar-bench-')));
  const started = Date.now();
  const seen = counter();
  let ran: PipelineEnd = {
    tokensIn: 0,
    tokensOut: 0,
    status: 'crashed',
    retries: 0,
    tamperWarnings: 0,
  };
  let scored: { passed: boolean; tampered: string[] } = { passed: false, tampered: [] };
  try {
    await write(workspace, task.files);
    ran = await drive(task, workspace, options, seen);
    scored = await score(task, workspace, options.repo ?? process.cwd());
  } catch (error) {
    // A crash is a result too: the other tasks must still run.
    ran = { ...ran, status: 'crashed' };
    seen.onEvent({ type: 'error', userMessage: String(error), retryable: false });
  } finally {
    // A folder still in use (Windows) is left for the system to clean up.
    const gone = { recursive: true, force: true, maxRetries: 3 };
    if (!options.keep) await rm(workspace, gone).catch(() => undefined);
  }
  return {
    task: task.id,
    language: task.language,
    ...seen.counts,
    ...ran,
    ...scored,
    problems: seen.problems.map((p) => anonymous(p, workspace)),
    seconds: Math.round((Date.now() - started) / 100) / 10,
    workspace,
  };
}
