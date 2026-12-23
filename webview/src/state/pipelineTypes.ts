/** What the pipeline screen shows. Built only by the reducer in pipelineView.ts. */
import type { ReportView, RunSummary, RunView } from '../pipelineProtocol';

export const LANES = ['architect', 'tester', 'developer', 'verify', 'reviewer'] as const;
export type LaneName = (typeof LANES)[number];

/** `stopped`: the run ended while this lane was still working. */
export type LaneStatus = 'idle' | 'running' | 'done' | 'failed' | 'skipped' | 'stopped';

export type LaneItem =
  | { kind: 'message'; id: string; role: 'user' | 'assistant'; text: string }
  | {
      kind: 'tool';
      id: string;
      callId: string;
      name: string;
      status: 'running' | 'done' | 'failed';
      /** The file, command or search it works on. */
      target?: string;
      result?: string;
    }
  | {
      kind: 'approval';
      id: string;
      title: string;
      status: 'pending' | 'approved' | 'rejected' | 'cancelled';
      /** The whole card, as the approval component needs it. */
      card: Record<string, unknown>;
      note?: string;
    }
  | {
      kind: 'verify';
      id: string;
      command: string;
      /** The run before the Developer, where failing is expected. */
      baseline: boolean;
      status: 'running' | 'passed' | 'failed';
      exitCode?: number | null;
      outputTail?: string;
    }
  | { kind: 'retry'; id: string; attempt: number; reason: string };

export interface Lane {
  name: LaneName | 'planner' | 'final';
  status: LaneStatus;
  /** How many times it has started (the attempt count). */
  runs: number;
  /** Set while running. */
  startedAt?: number;
  /** Time of the runs that are over. */
  doneMs: number;
  tokens: number;
  costUsd: number;
  items: LaneItem[];
}

export interface TaskView {
  id: string;
  title: string;
  description: string;
  doneWhen: string[];
  /** The task's own status from the saved run. */
  status: string;
  attempts: number;
  lanes: Record<LaneName, Lane>;
  /** The lane that ran last, to show where a failed task stopped. */
  lastLane?: LaneName;
}

export type Phase =
  | 'empty' // no run yet
  | 'loading' // start was pressed, nothing came back yet
  | 'planning'
  | 'running'
  | 'paused' // waiting at a gate for you
  | 'interrupted' // saved but nothing is working on it: it can be resumed
  | 'completed'
  | 'stopped'
  | 'failed';

export interface GateView {
  kind: string;
  /** Needed to answer; missing until the extension has shown the gate. */
  gateId?: string;
  message: string;
  /** The gate's own details from the saved run (task id, attempts, summary...). */
  data: Record<string, unknown>;
}

export interface ViewWarning {
  kind: string;
  message: string;
  taskId?: string;
}

export interface Totals {
  tokens: number;
  costUsd: number;
  /** False when some price was unknown: the money shown is "at least". */
  costKnown: boolean;
  estimated: boolean;
}

export type Ref =
  | { kind: 'task'; taskId: string; lane: LaneName }
  | { kind: 'planner' }
  | { kind: 'final' };

/** The Report tab's data for one run. */
export interface ReportState {
  runId: string;
  state: 'loading' | 'ready' | 'missing' | 'failed';
  data?: ReportView;
}

export interface PipelineView {
  /** Cards waiting for an answer, whether or not a role is working. */
  approvals: Extract<LaneItem, { kind: 'approval' }>[];
  runId?: string;
  run?: RunView;
  /** True while the extension is working on the run. */
  active: boolean;
  starting: boolean;
  phase: Phase;
  tasks: TaskView[];
  planner: Lane;
  /** The check of the whole project at the end. */
  final: Lane;
  gate?: GateView;
  warnings: ViewWarning[];
  checkpoints: { id: string; label: string }[];
  /** The last thing the extension said that needs reading (a refused click, a failure). */
  notice?: { level: 'info' | 'warning' | 'error'; text: string; fix?: string };
  /** What a pause for the provider is about: gone as soon as anything else happens. */
  pause?: string;
  /** Saved runs, newest first. Undefined until the list arrives. */
  runs?: RunSummary[];
  runsFailed: boolean;
  /** The proof report of the run on screen, once asked for. */
  report?: ReportState;
  totals: Totals;
  /** Where events go right now. */
  current?: Ref;
  /** The task whose lanes ran last: tests of that task are the ones being run. */
  lastTaskId?: string;
  /** The gate the extension showed last, to match its id with the saved gate. */
  pending?: { gateId: string; kind: string; message: string };
  /** The money counted so far in the session of the running role. */
  lastSpent: number;
}
