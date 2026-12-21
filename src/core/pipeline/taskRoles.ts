/**
 * The steps of a task that talk to a role and check its answer: the Tester (tests
 * first), the Reviewer (a clear verdict) and the checkpoint before a Developer attempt.
 */
import type { RunResult } from '../agent/loop';
import type { FileSystemPort } from '../ports';
import { runRoleChecked } from './roleRunner';
import type { RoleProfile } from './roles';
import { compareSnapshots, snapshotTests } from './tamper';
import { parseTestsWritten, parseVerdict } from './taskParse';
import type { Details, TaskEngineDeps, TaskFailure, TaskOutcome } from './taskTypes';
import type { AgentEvent } from '../types';
import type { Task, Warning } from './types';
import type { VerificationResult } from './verify';

/** What these steps need from the task being run. */
export interface StepHost {
  readonly deps: TaskEngineDeps;
  readonly signal: AbortSignal;
  readonly task: Task;
  readonly checkpoints: string[];
  readonly warnings: readonly Warning[];
  reviewerNotes?: string;
  readonly emit: (event: AgentEvent) => void;
  warn(kind: Warning['kind'], message: string): Warning;
  fail(reason: TaskFailure, message: string): Promise<TaskOutcome>;
  values(extra: Record<string, string>): Record<string, string>;
  unfinished(role: string, result: RunResult): Promise<TaskOutcome | undefined>;
  details(): Details;
}

export const bullets = (items: readonly string[]) =>
  items.length ? items.map((item) => `- ${item}`).join('\n') : '(none)';

export async function testerStep(
  host: StepHost,
  plan: string,
): Promise<TaskOutcome | undefined> {
  const { deps } = host;
  const fs: FileSystemPort = deps.roleDeps.session.tools.fs;
  const root = deps.roleDeps.session.tools.root;
  const before = await snapshotTests(fs, root, deps.testGlobs);
  const result = await runRoleChecked(
    deps.roles.tester as RoleProfile,
    host.values({ architect_plan: plan }),
    deps.roleDeps,
    host.signal,
    {
      taskId: host.task.id,
      check: (summary) =>
        parseTestsWritten(summary)
          ? undefined
          : 'Your summary has no TESTS_WRITTEN line listing the test files.',
      reminder: (problem) =>
        `${problem} Write the tests if you have not, then finish again with attempt_completion in the format from your instructions, starting with a TESTS_WRITTEN line.`,
    },
  );
  const stopped = await host.unfinished('tester', result);
  if (stopped) return stopped;
  if (result.status !== 'completed' || !parseTestsWritten(result.summary)) {
    host.warn('other', 'The tester did not say which tests it wrote.');
    return host.fail(
      'tests_not_written',
      'The tester finished without writing tests, so the task cannot go on.',
    );
  }
  const changes = compareSnapshots(before, await snapshotTests(fs, root, deps.testGlobs));
  if (changes.added.length + changes.modified.length === 0) {
    host.warn('other', 'The tester named test files but no test file changed on disk.');
  }
  return undefined;
}

export async function checkpoint(host: StepHost, attempt: number): Promise<void> {
  const taken = await host.deps.checkpoints?.snapshot(
    `before developer attempt ${attempt}`,
    host.signal,
  );
  if (taken?.id) {
    host.checkpoints.push(taken.id);
    host.emit({
      type: 'checkpoint_created',
      checkpointId: taken.id,
      label: `before developer attempt ${attempt}`,
    });
  }
  if (taken?.warning) host.warn('other', taken.warning);
}

export async function reviewerStep(host: StepHost, verdict: VerificationResult) {
  const { deps } = host;
  const diff = (await deps.diffOf?.()) ?? '(the change is not available as text)';
  const messages = host.warnings.map((w) => w.message);
  const result = await runRoleChecked(
    deps.roles.reviewer as RoleProfile,
    host.values({
      verify_output:
        verdict.status === 'unverified'
          ? 'UNVERIFIED: no automated tests were run.'
          : verdict.output,
      warnings: bullets(messages),
      diff,
    }),
    deps.roleDeps,
    host.signal,
    {
      taskId: host.task.id,
      check: (summary) =>
        parseVerdict(summary)
          ? undefined
          : 'Your first line must be VERDICT: APPROVE or VERDICT: CHANGES_NEEDED.',
      reminder: (problem) => `${problem} Finish again with attempt_completion.`,
    },
  );
  const stopped = await host.unfinished('reviewer', result);
  if (stopped) return stopped;
  const answer = result.status === 'completed' ? parseVerdict(result.summary) : undefined;
  if (!answer) {
    host.warn(
      'other',
      'The reviewer did not give a clear verdict, so the change was not accepted.',
    );
    host.reviewerNotes = result.status === 'completed' ? result.summary : undefined;
    return { verdict: 'CHANGES_NEEDED' as const, notes: host.reviewerNotes ?? '' };
  }
  host.reviewerNotes = answer.notes || undefined;
  return answer;
}
