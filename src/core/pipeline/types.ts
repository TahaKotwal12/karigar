/** The words the pipeline uses: a Run is made of Tasks, and may stop at a Gate. */

export const ROLE_NAMES = [
  'planner',
  'architect',
  'tester',
  'developer',
  'reviewer',
  'summarizer',
] as const;
export type RoleName = (typeof ROLE_NAMES)[number];

export type RunStatus =
  | 'planning'
  | 'awaiting_plan_approval'
  | 'running'
  | 'awaiting_decision'
  | 'verifying'
  | 'completed'
  | 'stopped'
  | 'failed';

export type TaskStatus =
  | 'pending'
  | 'architecting'
  | 'testing'
  | 'developing'
  | 'verifying'
  | 'reviewing'
  | 'passed'
  | 'failed'
  | 'skipped';

export interface Task {
  /** Stays the same when the task is moved or edited. */
  id: string;
  title: string;
  description: string;
  /** Concrete, testable checks. Never empty. */
  doneWhen: string[];
  filesHint: string[];
  status: TaskStatus;
  /** Developer attempts so far. */
  attempts: number;
}

export interface Plan {
  /** null: the planner found no test command. */
  testCommand: string | null;
  language: string;
  tasks: Task[];
  risks: string[];
}

/** Something the human should know, shown in the report. */
export interface Warning {
  kind: 'tamper' | 'skipped' | 'budget' | 'unverified' | 'guard' | 'other';
  message: string;
  taskId?: string;
}

/** A place where the run stops and waits for a person. */
export type Gate =
  | { kind: 'plan_approval' }
  | { kind: 'task_failed'; taskId: string; attempts: number; explanation: string }
  | { kind: 'budget'; explanation: string }
  | { kind: 'need_test_command' }
  /** `passed` is null when no automated tests ran (UNVERIFIED). */
  | { kind: 'accept_result'; summary: string; passed: boolean | null };

export interface Run {
  id: string;
  requirement: string;
  status: RunStatus;
  plan?: Plan;
  gate?: Gate;
  warnings: Warning[];
  /** The test command chosen for the run (setting, detection, plan or the person). */
  testCommand?: string;
  /** The person chose to go without automated tests. Only they can set this. */
  unverified?: boolean;
  /** Id of the snapshot taken before anything changed; "restore" goes back to it. */
  startCheckpoint?: string;
  /** Checkpoint ids, oldest first. */
  checkpoints: string[];
  startedAt: number;
  finishedAt?: number;
}

export const MAX_TASKS = 8;
