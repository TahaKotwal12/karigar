/**
 * Finds how this project runs its tests (docs/PIPELINE.md). Only finding: the
 * command must still pass the command policy before anything runs it.
 */
import { FileSystemError } from '../errors';
import type { FileSystemPort, TerminalResult } from '../ports';
import type { ToolRegistry } from '../tools/registry';
import type { ToolContext } from '../tools/types';
import { parseTestOutput, type TestCounts } from './testOutput';
import type { Task, Warning } from './types';

export interface TestCommand {
  command: string;
  /** Shown to the user, so they know why this command was chosen. */
  source: string;
}

const found = (command: string, source: string): TestCommand => ({ command, source });

async function read(fs: FileSystemPort, path: string): Promise<string | undefined> {
  try {
    return new TextDecoder().decode(await fs.readFile(path));
  } catch (error) {
    if (error instanceof FileSystemError) return undefined;
    throw error;
  }
}

function hasTestScript(packageJson: string): boolean {
  try {
    const parsed = JSON.parse(packageJson) as { scripts?: { test?: unknown } } | null;
    const script = parsed?.scripts?.test;
    // "npm init" writes a placeholder that only fails.
    return (
      typeof script === 'string' && !!script && !script.includes('no test specified')
    );
  } catch {
    return false;
  }
}

async function nodeCommand(fs: FileSystemPort, root: string) {
  const manifest = await read(fs, `${root}/package.json`);
  if (!manifest || !hasTestScript(manifest)) return undefined;
  const has = async (name: string) => !!(await fs.stat(`${root}/${name}`));
  let manager = 'npm';
  if (await has('pnpm-lock.yaml')) manager = 'pnpm';
  else if (await has('yarn.lock')) manager = 'yarn';
  return found(`${manager} test`, 'the "test" script in package.json');
}

async function usesPytest(fs: FileSystemPort, root: string): Promise<boolean> {
  if (await fs.stat(`${root}/pytest.ini`)) return true;
  if ((await read(fs, `${root}/pyproject.toml`))?.includes('pytest')) return true;
  if ((await fs.stat(`${root}/tests`))?.type !== 'directory') return false;
  const entries = await fs.readDirectory(`${root}/tests`);
  return entries.some((entry) => /^test_.*\.py$/.test(entry.name));
}

/** In this order, the first file present decides. */
const BY_FILE: [file: string, command: string][] = [
  ['go.mod', 'go test ./...'],
  ['Cargo.toml', 'cargo test'],
  ['pom.xml', 'mvn -q test'],
  ['build.gradle', 'gradle test'],
  ['build.gradle.kts', 'gradle test'],
];

/** undefined means: ask the user. Verification is never silently skipped. */
export async function detectTestCommand(
  fs: FileSystemPort,
  root: string,
  configured?: string,
): Promise<TestCommand | undefined> {
  const chosen = configured?.trim();
  if (chosen) return found(chosen, 'your karigar.testCommand setting');
  const node = await nodeCommand(fs, root);
  if (node) return node;
  if (await usesPytest(fs, root)) return found('pytest', 'the Python test files');
  for (const [file, command] of BY_FILE) {
    if (await fs.stat(`${root}/${file}`)) return found(command, file);
  }
  return undefined;
}

// ---- running the tests ---------------------------------------------------------

export type VerifyStatus =
  | 'passed'
  | 'failed'
  | 'timed_out'
  /** The command never started: policy blocked it or the user said no. */
  | 'not_run'
  /** No command, and the user chose to go without tests. Labelled in red. */
  | 'unverified'
  /** No command and no choice yet: the run must ask. Never skipped silently. */
  | 'needs_command';

export type BaselineOutcome =
  /** Failed with failing tests: what we hope for before the Developer starts. */
  | 'failing'
  /** Passed already: the new tests may not test anything new. */
  | 'already_passing'
  /** Failed without any failing test (crash, missing import): not "the right reason". */
  | 'broken';

export interface VerificationResult {
  status: VerifyStatus;
  mode: 'verify' | 'baseline';
  command?: string;
  exitCode: number | null;
  timedOut: boolean;
  /** Best-effort numbers from the output. Never used to decide the status. */
  counts?: TestCounts;
  /** What the command tool returned: cleaned, secrets hidden, last 8000 characters. */
  output: string;
  /** One plain sentence. */
  summary: string;
  baseline?: BaselineOutcome;
  warnings: Warning[];
}

export interface VerifyContext {
  registry: ToolRegistry;
  /** Where commands run and who approves them. */
  tools: ToolContext;
  /** Detected or configured. Undefined means there is none. */
  command?: string;
  /** baseline: run before the Developer, failing is expected. */
  mode?: 'verify' | 'baseline';
  /** Only true when the user explicitly chose to go without automated tests. */
  allowUnverified?: boolean;
  cwd?: string;
  timeoutSec?: number;
  /** Stops the command when the person stops the run. */
  signal?: AbortSignal;
}

const noteWarning = (kind: Warning['kind'], message: string, task: Task): Warning => ({
  kind,
  message,
  taskId: task.id,
});

function classify(result: TerminalResult): VerifyStatus {
  if (result.timedOut) return 'timed_out';
  return result.exitCode === 0 ? 'passed' : 'failed';
}

/** Advisory only: it reads text a test could print. The status never depends on it. */
function baselineOf(
  status: VerifyStatus,
  output: string,
  counts?: TestCounts,
): BaselineOutcome | undefined {
  if (status === 'passed') return 'already_passing';
  if (status !== 'failed') return undefined;
  // go test without -v only prints a FAIL line per package.
  const goFailed = /^FAIL[ 	]/m.test(output);
  return (counts && counts.failed > 0) || goFailed ? 'failing' : 'broken';
}

function sentence(
  status: VerifyStatus,
  mode: 'verify' | 'baseline',
  baseline: BaselineOutcome | undefined,
  counts: TestCounts | undefined,
  output: string,
): string {
  const numbers = counts
    ? ` (${counts.passed} passed, ${counts.failed} failed, ${counts.skipped} skipped)`
    : '';
  if (status === 'not_run') return `The tests did not run. ${output}`.trim();
  if (status === 'timed_out') return 'The tests were stopped because they ran too long.';
  if (mode === 'baseline') {
    if (baseline === 'failing')
      return `The new tests fail, as expected before coding${numbers}.`;
    if (baseline === 'already_passing') {
      return `The tests already pass before any coding${numbers}, so they may not test anything new.`;
    }
    return 'The tests failed to run properly (not because a test failed). They may have an error.';
  }
  return status === 'passed' ? `The tests pass${numbers}.` : `The tests fail${numbers}.`;
}

/**
 * Runs the test command ourselves, through the same door the agents use
 * (command policy, approval, time limit, output cut). The exit code decides; the
 * numbers read from the output are only extra detail.
 */
export async function runVerification(
  task: Task,
  ctx: VerifyContext,
): Promise<VerificationResult> {
  const mode = ctx.mode ?? 'verify';
  const command = ctx.command?.trim();
  const base = { mode, exitCode: null, timedOut: false, output: '', warnings: [] };
  if (!command) {
    if (!ctx.allowUnverified) {
      return {
        ...base,
        status: 'needs_command',
        summary: 'No test command was found. Choose one, or choose to go without tests.',
      };
    }
    return {
      ...base,
      status: 'unverified',
      summary: 'UNVERIFIED: no automated tests were run for this task.',
      warnings: [
        noteWarning(
          'unverified',
          'No automated tests ran: this task is UNVERIFIED.',
          task,
        ),
      ],
    };
  }

  let raw: TerminalResult | undefined;
  const terminal = ctx.tools.terminal;
  // Wrap the terminal to keep the real exit code; the tool only returns text.
  const tools: ToolContext = terminal
    ? {
        ...ctx.tools,
        terminal: {
          run: async (request) => {
            raw = await terminal.run(request);
            return raw;
          },
        },
      }
    : ctx.tools;
  const outcome = await ctx.registry.execute(
    'execute_command',
    {
      command,
      ...(ctx.cwd && { cwd: ctx.cwd }),
      ...(ctx.timeoutSec && { timeoutSec: ctx.timeoutSec }),
    },
    'agent',
    ctx.signal ? { ...tools, signal: ctx.signal } : tools,
  );
  if (!raw) {
    return {
      ...base,
      command,
      status: 'not_run',
      output: outcome.content,
      summary: sentence('not_run', mode, undefined, undefined, outcome.content),
    };
  }

  const status = classify(raw);
  const counts = parseTestOutput(raw.output);
  const baseline =
    mode === 'baseline' ? baselineOf(status, raw.output, counts) : undefined;
  const warnings: Warning[] = [];
  if (mode === 'verify' && status === 'passed' && counts) {
    if (counts.failed > 0) {
      warnings.push(
        noteWarning(
          'other',
          `The command exited with success but its output mentions ${counts.failed} failed tests. The exit code was trusted.`,
          task,
        ),
      );
    }
    if (counts.total === 0) {
      warnings.push(noteWarning('other', 'The command passed but ran no tests.', task));
    }
  }
  if (mode === 'verify' && counts && counts.skipped > 0) {
    warnings.push(noteWarning('skipped', `${counts.skipped} tests were skipped.`, task));
  }
  return {
    status,
    mode,
    command,
    exitCode: raw.exitCode,
    timedOut: raw.timedOut,
    ...(counts && { counts }),
    output: outcome.content,
    summary: sentence(status, mode, baseline, counts, outcome.content),
    ...(baseline && { baseline }),
    warnings,
  };
}
