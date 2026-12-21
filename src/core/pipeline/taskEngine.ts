/**
 * Runs ONE task through the pipeline (docs/PIPELINE.md):
 * Architect, Tester, baseline run, then up to `maxAttempts` rounds of
 * Developer, independent test run, test tamper check and Reviewer.
 * Passing or failing is decided here from the exit code and the Reviewer's
 * verdict, never from what a role says about its own work. The run-level gates
 * (plan approval, retries exhausted, budget) belong to the orchestrator (T24c).
 */
import { AbortedError, KarigarError, PipelineStateError } from '../errors';
import type { RunResult } from '../agent/loop';
import { feedbackFor, runRole } from './roleRunner';
import type { RoleProfile } from './roles';
import { canMoveTask, moveTask } from './runState';
import { compareSnapshots, snapshotTests, tamperWarnings } from './tamper';
import { bullets, checkpoint, reviewerStep, testerStep } from './taskRoles';
import type { Details, TaskEngineDeps, TaskFailure, TaskOutcome } from './taskTypes';
import type { Task, TaskStatus, Warning } from './types';
import { runVerification, type VerificationResult } from './verify';

export type { TaskEngineDeps, TaskFailure, TaskOutcome } from './taskTypes';

const REQUIRED_ROLES = ['architect', 'tester', 'developer', 'reviewer'] as const;

class TaskRun {
  task: Task;
  readonly warnings: Warning[] = [];
  readonly checkpoints: string[] = [];
  private verification?: VerificationResult;
  reviewerNotes?: string;
  private feedback = '';

  constructor(
    start: Task,
    readonly deps: TaskEngineDeps,
    readonly signal: AbortSignal,
  ) {
    this.task = start;
  }

  get emit() {
    return this.deps.roleDeps.onEvent;
  }

  details(): Details {
    return {
      task: this.task,
      warnings: [...this.warnings],
      checkpoints: [...this.checkpoints],
      ...(this.verification && { verification: this.verification }),
      ...(this.reviewerNotes && { reviewerNotes: this.reviewerNotes }),
    };
  }

  private async move(to: TaskStatus): Promise<void> {
    this.task = moveTask(this.task, to);
    await this.deps.onTask?.(this.task);
  }

  /** Each message is shown once per task, even if a later attempt repeats it. */
  warn(kind: Warning['kind'], message: string): Warning {
    const known = this.warnings.find((w) => w.kind === kind && w.message === message);
    if (known) return known;
    const warning: Warning = { kind, message, taskId: this.task.id };
    this.warnings.push(warning);
    this.emit({ type: 'warning', message });
    return warning;
  }

  async fail(reason: TaskFailure, message: string): Promise<TaskOutcome> {
    if (canMoveTask(this.task.status, 'failed')) await this.move('failed');
    return { status: 'failed', reason, message, ...this.details() };
  }

  values(extra: Record<string, string>): Record<string, string> {
    const { task, deps } = this;
    return {
      requirement: deps.requirement,
      task_title: task.title,
      task_description: task.description,
      done_when: bullets(task.doneWhen),
      test_command: deps.command ?? '(none)',
      ...extra,
    };
  }

  /** The tests as the Tester left them, once the Developer's turn begins. */
  private tested: Awaited<ReturnType<typeof snapshotTests>> | undefined;
  private readonly tamper = new Set<string>();

  /** A role that did not finish its job: what the task does about it. */
  async unfinished(role: string, result: RunResult): Promise<TaskOutcome | undefined> {
    if (result.status === 'completed') return undefined;
    if (
      this.signal.aborted ||
      (result.status === 'stopped' && result.reason === 'aborted')
    ) {
      return { status: 'stopped', ...this.details() };
    }
    if (result.status === 'waiting') {
      return this.fail(
        'role_waiting',
        `The ${role} asked a question and the run cannot answer it: ${result.question}`,
      );
    }
    if (result.status === 'failed') {
      return this.fail(
        'role_failed',
        `The ${role} could not work: ${result.userMessage}`,
      );
    }
    return undefined; // stopped for another reason: callers decide
  }

  /** Runs the test command ourselves, with events around it. */
  private async verify(mode: 'verify' | 'baseline'): Promise<VerificationResult> {
    const { deps } = this;
    if (deps.command) this.emit({ type: 'verify_started', command: deps.command });
    const result = await runVerification(this.task, {
      registry: deps.roleDeps.session.registry,
      tools: deps.roleDeps.session.tools,
      mode,
      signal: this.signal,
      ...(deps.command && { command: deps.command }),
      ...(deps.allowUnverified && { allowUnverified: true }),
      ...(deps.cwd && { cwd: deps.cwd }),
      ...(deps.timeoutSec && { timeoutSec: deps.timeoutSec }),
    });
    if (result.command) {
      this.emit({
        type: 'verify_result',
        command: result.command,
        passed: result.status === 'passed',
        exitCode: result.exitCode,
        outputTail: result.output.slice(-2000),
      });
    }
    for (const w of result.warnings) this.warn(w.kind, w.message);
    this.verification = mode === 'verify' ? result : this.verification;
    return result;
  }

  /** Warns about test files that differ from how the Tester left them. */
  private async checkTests(): Promise<void> {
    if (!this.tested) return;
    const { fs, root } = this.deps.roleDeps.session.tools;
    const now = await snapshotTests(fs, root, this.deps.testGlobs);
    for (const w of tamperWarnings(compareSnapshots(this.tested, now), this.task.id)) {
      if (!this.tamper.has(w.message)) this.warn('tamper', w.message);
      this.tamper.add(w.message);
    }
  }

  /**
   * A stop, a reload or a failure must not skip the check: the next try takes a new
   * copy of the tests and would not notice what changed before it.
   */
  private async checked(outcome: TaskOutcome): Promise<TaskOutcome> {
    if (outcome.status === 'passed') return outcome;
    await this.checkTests().catch(() => undefined);
    return { ...outcome, ...this.details() };
  }

  async run(): Promise<TaskOutcome> {
    try {
      return await this.checked(await this.steps());
    } catch (error) {
      if (error instanceof AbortedError) {
        return this.checked({ status: 'stopped', ...this.details() });
      }
      // Never leave a task half done with a thrown error: say what happened.
      const why =
        error instanceof KarigarError
          ? error.userMessage
          : 'Something unexpected went wrong. Try the task again.';
      const message = `A step could not be completed. ${why}`;
      try {
        return await this.checked(await this.fail('role_failed', message));
      } catch {
        // Saving the failure failed too (for example the disk): still report it.
        return { status: 'failed', reason: 'role_failed', message, ...this.details() };
      }
    }
  }

  private async steps(): Promise<TaskOutcome> {
    const { deps } = this;
    const missing = REQUIRED_ROLES.find((name) => !deps.roles[name]);
    if (missing)
      return this.fail('role_failed', 'The role "' + missing + '" is not set up.');
    // A task a person sends round again starts from the beginning.
    if (this.task.status === 'failed') await this.move('pending');
    if (this.task.status !== 'pending') throw new PipelineStateError('illegal_move');
    if (this.task.attempts >= deps.maxAttempts) {
      return this.fail(
        'retries_exhausted',
        'The limit of ' + deps.maxAttempts + ' attempts was already used.',
      );
    }
    if (!deps.command && !deps.allowUnverified) {
      return this.fail(
        'needs_test_command',
        'No test command was found. Choose one, or choose to go without tests.',
      );
    }

    // 1. Architect
    await this.move('architecting');
    const architect = await runRole(
      deps.roles.architect as RoleProfile,
      this.values({}),
      deps.roleDeps,
      this.signal,
      this.task.id,
    );
    const stopped = await this.unfinished('architect', architect);
    if (stopped) return stopped;
    let plan = '';
    if (architect.status === 'completed') plan = architect.summary;
    else
      this.warn('other', 'The architect stopped early, so there is no design to follow.');

    // 2. Tester: tests first
    await this.move('testing');
    // Without a test command nothing could run the tests, so the Tester is skipped.
    const tester = deps.command ? await testerStep(this, plan) : undefined;
    if (tester) return tester;

    // 3. Baseline: tests are expected to fail now
    if (deps.command) {
      const base = await this.verify('baseline');
      if (base.baseline === 'already_passing') this.warn('other', base.summary);
      else if (
        base.baseline === 'broken' ||
        base.status === 'not_run' ||
        base.status === 'timed_out'
      ) {
        this.warn('other', `Baseline run: ${base.summary}`);
      }
    }
    return this.attempts(plan);
  }

  private async attempts(plan: string): Promise<TaskOutcome> {
    const { deps } = this;
    const { fs, root } = deps.roleDeps.session.tools;
    // The tests as the Tester left them: every Developer attempt is compared with this.
    this.tested = await snapshotTests(fs, root, deps.testGlobs);

    for (;;) {
      const limit = deps.stopIf?.();
      if (limit) return this.fail('budget_reached', limit);
      const attempt = this.task.attempts + 1;
      await checkpoint(this, attempt);
      await this.move('developing');
      const dev = await runRole(
        deps.roles.developer as RoleProfile,
        this.values({
          architect_plan: plan,
          attempt: String(attempt),
          max_attempts: String(deps.maxAttempts),
          feedback: this.feedback || '(none)',
        }),
        deps.roleDeps,
        this.signal,
        this.task.id,
      );
      const stopped = await this.unfinished('developer', dev);
      if (stopped) return stopped;
      if (dev.status === 'stopped')
        this.warn('other', `The developer stopped early (${dev.reason}).`);

      await this.move('verifying');
      const verdict = await this.verify('verify');
      if (verdict.status === 'not_run')
        return this.fail('tests_not_run', verdict.summary);

      await this.checkTests();

      let problem: string | undefined;
      if (verdict.status === 'failed' || verdict.status === 'timed_out') {
        problem = verdict.summary;
        this.feedback = feedbackFor({
          attempt,
          maxAttempts: deps.maxAttempts,
          ...(deps.command && { command: deps.command }),
          output: verdict.output,
        });
      } else {
        await this.move('reviewing');
        const review = await reviewerStep(this, verdict);
        if ('status' in review) return review;
        if (review.verdict === 'APPROVE') {
          await this.move('passed');
          return {
            status: 'passed',
            unverified: verdict.status === 'unverified',
            ...this.details(),
          };
        }
        problem = 'The reviewer asked for changes.';
        this.feedback = feedbackFor({
          attempt,
          maxAttempts: deps.maxAttempts,
          reviewerNotes: review.notes,
        });
      }

      if (attempt >= deps.maxAttempts) {
        return this.fail(
          'retries_exhausted',
          `${problem} The limit of ${deps.maxAttempts} attempts was reached.`,
        );
      }
      this.emit({
        type: 'retry',
        taskId: this.task.id,
        attempt: attempt + 1,
        reason: problem,
      });
    }
  }
}

export function runTask(
  task: Task,
  deps: TaskEngineDeps,
  signal: AbortSignal,
): Promise<TaskOutcome> {
  return new TaskRun(task, deps, signal).run();
}
