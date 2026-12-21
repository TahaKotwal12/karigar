/** What the task engine is given and what it gives back. */
import type { ToolContext } from '../tools/types';
import type { RoleDeps } from './roleRunner';
import type { RoleProfile } from './roles';
import type { Task, Warning } from './types';
import type { VerificationResult } from './verify';

export interface TaskEngineDeps {
  roles: Readonly<Record<string, RoleProfile>>;
  /** Also where every event goes: `roleDeps.onEvent`. */
  roleDeps: RoleDeps;
  requirement: string;
  /** The test command; undefined means there is none. */
  command?: string;
  /** Only true when the person chose to go without automated tests. */
  allowUnverified?: boolean;
  cwd?: string;
  timeoutSec?: number;
  /**
   * Developer rounds allowed in total, counting those already made. A task that
   * has used them all fails at once, so a retry after a gate must pass a larger number.
   */
  maxAttempts: number;
  testGlobs?: readonly string[];
  checkpoints?: ToolContext['checkpoints'];
  /** A reason to stop before the next Developer attempt (the run budget), or nothing. */
  stopIf?(): string | undefined;
  /** The change made so far, for the Reviewer. */
  diffOf?(): Promise<string | undefined>;
  /** Called after every task status change, so the caller can save. */
  onTask?(task: Task): void | Promise<void>;
}

export type TaskFailure =
  | 'retries_exhausted'
  | 'tests_not_written'
  | 'needs_test_command'
  | 'tests_not_run'
  | 'role_failed'
  | 'role_waiting'
  /** The run's money or token limit was reached. */
  | 'budget_reached';

export interface Details {
  task: Task;
  warnings: Warning[];
  /** Checkpoint ids taken before Developer attempts. */
  checkpoints: string[];
  verification?: VerificationResult;
  reviewerNotes?: string;
}

/**
 * Trust `status` and `reason`, not `task.status`: a task that never started
 * (needs_test_command) stays pending, and a stopped one stays at the step it was on.
 * The task given to `runTask` must be pending, or failed (it is restarted).
 */
export type TaskOutcome =
  | ({ status: 'passed'; unverified: boolean } & Details)
  | ({ status: 'failed'; reason: TaskFailure; message: string } & Details)
  | ({ status: 'stopped' } & Details);
