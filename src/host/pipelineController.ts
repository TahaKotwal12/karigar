/**
 * Runs the pipeline for the view. It checks what the view sends, builds and drives
 * one run at a time, shows each gate in the view and waits for the answer, and sends
 * back the run as saved plus its events. It never holds a key and never trusts a message.
 */
import { DEMO_REQUIREMENT } from './ids';
import { dropSeen } from './replay';
import { AbortedError, KarigarError } from '../core/errors';
import { parseDecision } from '../core/pipeline/gateDecisions';
import { gateMessage, type DecisionFor, type GatePort } from '../core/pipeline/gates';
import type { OrchestratorDeps } from '../core/pipeline/orchestrator';
import { startRun } from '../core/pipeline/orchestrator';
import { resumeRun } from '../core/pipeline/resume';
import { PAUSE } from '../core/pipeline/runState';
import { viewMessage } from './viewSafe';
import { RunStore } from '../core/pipeline/runStore';
import type { Gate, Run } from '../core/pipeline/types';
import type { FileSystemPort } from '../core/ports';
import { redact } from '../core/safety/redact';
import type { AgentEvent } from '../core/types';
import {
  parsePipelineToHost,
  parsePipelineToWebview,
  type PipelineToHost,
  type PipelineToWebview,
  reportViewSchema,
  type RunView,
} from '../../webview/src/pipelineProtocol';
import type { ApprovalControls } from './controller';

/** What the controller hands over so the run can be built from the user's settings. */
export interface BuildContext {
  /** A run carried on later: what it wrote before is no longer remembered. */
  resumed?: boolean;
  store: RunStore;
  gates: GatePort;
  onEvent(event: AgentEvent): void;
}

export interface BuiltPipeline {
  deps: OrchestratorDeps;
  /** Answers the tool approval cards of the roles. */
  approvals?: ApprovalControls & { dispose?(): void };
}

const MAX_REPLAY = 5_000;

/** Rejects with a KarigarError (plain words) when the setup is not ready. */
export type BuildPipeline = (context: BuildContext) => Promise<BuiltPipeline>;

export interface PipelineOptions {
  fs: FileSystemPort;
  storage: string;
  build: BuildPipeline;
  /** Whether the user trusts this workspace. Untrusted: no run, resume or restore. */
  trusted?(): boolean;
  /** True while the chat's undo is putting files back: no run, resume or restore. */
  chatUndoing?(): boolean;
  /** Only in development: a run of scripted roles that needs no API key. */
  demoBuild?: BuildPipeline;
  /** Puts the project back to a checkpoint. */
  restore?(
    checkpointId: string,
    context: {
      signal: AbortSignal;
      /** Events (approval cards) for the view. */
      onEvent(event: AgentEvent): void;
      /** Where the answers to those cards go. */
      useApprovals(approvals: ApprovalControls): void;
    },
  ): Promise<void>;
  /** Shows a file in the editor (the proof report as Markdown). */
  openFile?(path: string): Promise<void>;
  log?(error: unknown): void;
  note?(event: AgentEvent): void;
  redact?(text: string): string;
  /** Masks only the saved keys, for approval cards. */
  mask?(text: string): string;
  /** Called when a gate waits, in case the view is out of sight. */
  needsUser?(): void;
}

interface Pending {
  runId: string;
  gateId: string;
  kind: Gate['kind'];
  message: string;
  resolve(decision: unknown): void;
}

const BUSY = 'A pipeline run is already going. Press Stop first.';
const UNDOING = 'The chat is putting files back. Answer it there, then try again.';
const CRASHED = 'Something went wrong inside Karigar. Try again.';
const CLOSED = 'That question is no longer open. Answer the one shown now.';
const BAD_ANSWER =
  'That answer does not fit this question. Use the buttons under the question.';
const DEMO_RUN =
  'That was a demo run. It cannot be resumed or restored: start a new demo instead.';
const NOT_THIS_RUN =
  'That checkpoint does not belong to this run. Pick one listed under this run.';
const NO_RESTORE =
  'Going back to a checkpoint is not available here. Open the project folder in VS Code and try again.';
const RESTORED = 'The project is back to how it was at that checkpoint.';
const RESTORE_FAILED =
  'The project could not be put back. Nothing was changed by this click. Close programs using these files and try again.';
const NO_REPORT = 'This run has no proof report yet. It is written when the run ends.';
const UNTRUSTED =
  'This folder is not trusted, so the Pipeline cannot run here. Trust the folder (the banner at the top of VS Code) to use it.';
const OPEN_FAILED = 'The report could not be opened. Try again.';
const LIST_FAILED = 'The saved runs could not be read. Restart VS Code and look again.';

export class PipelineController {
  readonly store: RunStore;
  private sink: (message: PipelineToWebview) => void = () => {};
  private active?: AbortController;
  private unfinished?: Promise<unknown>;
  private pending?: Pending;
  private current?: Run;
  private approvals?: BuiltPipeline['approvals'];
  /** Live events waiting for a replay to finish. */
  private held?: AgentEvent[];

  constructor(private readonly options: PipelineOptions) {
    this.store = new RunStore(options.fs, options.storage, {
      redact: (text) => this.hide(text),
      ...(options.log && { onError: options.log }),
      onSaved: (run) => this.saved(run),
    });
  }

  /** Returns a function that detaches this view. */
  attach(post: (message: PipelineToWebview) => void): () => void {
    this.sink = post;
    return () => {
      if (this.sink !== post) return;
      this.sink = () => {};
      // Nobody can answer a question any more: pause, so nothing waits for ever.
      this.pause();
    };
  }

  /** Approval cards still waiting, kept to show again to a page that was reloaded. */
  private readonly cards = new Map<string, AgentEvent>();

  /**
   * The only way out to the view: secrets are hidden (see viewSafe), the shape
   * is checked, and a view that is gone cannot break a run.
   */
  private post(message: PipelineToWebview): void {
    try {
      const mask = this.options.mask ?? ((text: string) => text);
      const shown = viewMessage(message, (text) => this.hide(text), mask);
      const safe = parsePipelineToWebview(JSON.parse(JSON.stringify(shown)));
      if (safe) this.sink(safe);
      else this.options.log?.(new Error(`pipeline: dropped a ${message.type} message`));
    } catch (error) {
      this.options.log?.(error);
    }
  }

  /** `data` comes from the view and is not trusted. */
  receive(data: unknown): void {
    const message = parsePipelineToHost(data);
    if (!message) return;
    switch (message.type) {
      case 'pipeline_ready':
        return void this.sendAll();
      case 'pipeline_start':
        return this.start(message.requirement);
      case 'pipeline_resume':
        return void this.resume(message.runId);
      case 'pipeline_answer':
        return this.answer(message);
      case 'pipeline_stop':
        return this.stop();
      case 'pipeline_list':
        return void this.sendList();
      case 'pipeline_restore':
        return void this.restore(message.runId, message.checkpointId);
      case 'pipeline_decide':
        return this.approvals?.decide(message.id, {
          approved: message.approved,
          ...(message.reason !== undefined && { reason: message.reason }),
          ...(message.edited !== undefined && { edited: message.edited }),
          ...(message.always !== undefined && { always: message.always }),
        });
      case 'pipeline_report':
        return void this.sendReport(message.runId);
      case 'pipeline_open_report':
        return void this.openReport(message.runId);
      case 'pipeline_view_diff':
        return void this.approvals?.viewDiff(message.id);
    }
  }

  stop(): void {
    this.active?.abort();
  }

  /** True while a run or a restore is working in the folder. */
  get working(): boolean {
    return this.active !== undefined;
  }

  /** Lets go of the run without ending it, so it can be resumed later. */
  pause(): void {
    this.active?.abort(PAUSE);
  }

  /** Resolves when the run has really ended. */
  async idle(): Promise<void> {
    await this.unfinished;
  }

  async dispose(): Promise<void> {
    this.pause();
    await this.idle();
  }

  // ---- gates -----------------------------------------------------------------------

  /** Shown to the view; resolved by `pipeline_answer`. */
  readonly gates: GatePort = {
    ask: <K extends Gate['kind']>(
      request: { gateId: string; gate: Extract<Gate, { kind: K }> },
      signal: AbortSignal,
    ) =>
      new Promise<DecisionFor[K]>((resolve, reject) => {
        if (signal.aborted) return reject(new AbortedError());
        const pending: Pending = {
          runId: this.current?.id ?? '',
          gateId: request.gateId,
          kind: request.gate.kind,
          message: gateMessage(request.gate),
          resolve: (decision) => {
            signal.removeEventListener('abort', onAbort);
            resolve(decision as DecisionFor[K]);
          },
        };
        const onAbort = () => {
          if (this.pending === pending) this.pending = undefined;
          reject(new AbortedError());
        };
        signal.addEventListener('abort', onAbort, { once: true });
        this.pending = pending;
        this.postGate(pending);
        this.options.needsUser?.();
      }),
  };

  private postGate(p: Pending): void {
    this.post({
      type: 'pipeline_gate',
      runId: p.runId,
      gateId: p.gateId,
      kind: p.kind,
      message: p.message,
    });
  }

  private answer(message: Extract<PipelineToHost, { type: 'pipeline_answer' }>): void {
    const pending = this.pending;
    if (!pending || pending.gateId !== message.gateId)
      return this.notice('warning', CLOSED);
    const decision = parseDecision(pending.kind, message.decision);
    if (!decision) return this.notice('warning', BAD_ANSWER);
    this.pending = undefined;
    pending.resolve(decision);
  }

  // ---- runs ------------------------------------------------------------------------

  /** Takes the one place for a run before anything is awaited, so two clicks cannot both go. */
  private claim(): AbortController | undefined {
    // Not told means not trusted.
    if (!(this.options.trusted?.() ?? false)) {
      this.notice('warning', UNTRUSTED);
      return undefined;
    }
    if (this.active) {
      this.notice('warning', BUSY);
      return undefined;
    }
    if (this.options.chatUndoing?.()) {
      this.notice('warning', UNDOING);
      return undefined;
    }
    this.active = new AbortController();
    return this.active;
  }

  /** The developer-only demo run. Does nothing when the extension is not in development. */
  startDemo(requirement: string): void {
    const demo = this.options.demoBuild;
    if (!demo) return;
    const abort = this.claim();
    if (!abort) return;
    this.current = undefined;
    this.launch(abort, (deps, signal) => startRun(deps, requirement, signal), demo);
  }

  private start(requirement: string): void {
    const abort = this.claim();
    if (!abort) return;
    this.current = undefined; // events and gates must not carry the last run's id
    this.launch(abort, (deps, signal) => startRun(deps, requirement, signal));
  }

  private launch(
    abort: AbortController,
    work: (deps: OrchestratorDeps, signal: AbortSignal) => Promise<unknown>,
    build: BuildPipeline = this.options.build,
    resumed = false,
  ) {
    const done = (async () => {
      try {
        const built = await build({
          store: this.store,
          gates: this.gates,
          onEvent: (event) => this.forward(event),
          ...(resumed && { resumed }),
        });
        this.approvals = built.approvals;
        if (!abort.signal.aborted) await work(built.deps, abort.signal);
      } catch (error) {
        this.fail(error);
      } finally {
        this.approvals?.dispose?.();
        this.approvals = undefined;
        this.cards.clear();
        this.pending = undefined;
        this.active = undefined;
        if (this.current) this.postRun(this.current);
        await this.sendList();
      }
    })();
    this.unfinished = done;
  }

  private async resume(runId: string): Promise<void> {
    const abort = this.claim();
    if (!abort) return;
    try {
      const { run } = await this.store.load(runId);
      if (run.requirement === DEMO_REQUIREMENT) {
        this.active = undefined;
        return this.notice('warning', DEMO_RUN);
      }
      // A run that is not on screen yet needs its lanes filled from the stored events.
      const shown = this.current?.id === run.id;
      this.current = run;
      this.postRun(run);
      if (!shown) await this.replay(run.id);
    } catch (error) {
      this.active = undefined;
      return this.fail(error);
    }
    this.launch(
      abort,
      (deps, signal) => resumeRun(deps, runId, signal),
      this.options.build,
      true,
    );
  }

  private async restore(runId: string, checkpointId: string): Promise<void> {
    const abort = this.claim();
    if (!abort) return;
    try {
      const { run } = await this.store.load(runId);
      if (run.requirement === DEMO_REQUIREMENT) return this.notice('warning', DEMO_RUN);
      const shown = this.current?.id === run.id;
      this.current = run; // the approval card shows under this run
      if (!shown) {
        this.postRun(run);
        await this.replay(run.id);
      }
      // The snapshot taken before anything changed is kept apart from the list.
      if (
        !run.checkpoints.includes(checkpointId) &&
        run.startCheckpoint !== checkpointId
      ) {
        return this.notice('warning', NOT_THIS_RUN);
      }
      if (!this.options.restore) return this.notice('warning', NO_RESTORE);
      await this.options.restore(checkpointId, {
        signal: abort.signal,
        onEvent: (event) => this.forward(event),
        useApprovals: (approvals) => (this.approvals = approvals),
      });
      this.notice('info', RESTORED);
    } catch (error) {
      this.fail(error, RESTORE_FAILED);
    } finally {
      this.approvals = undefined;
      this.active = undefined;
    }
  }

  // ---- what the view sees ----------------------------------------------------------

  private saved(run: Run): void {
    if (this.current && this.current.id !== run.id && !this.active) return;
    this.current = run;
    this.postRun(run);
  }

  private postRun(run: Run): void {
    this.post({ type: 'pipeline_run', run: run as RunView, active: !!this.active });
  }

  private forward(event: AgentEvent): void {
    this.options.note?.(event);
    if (event.type === 'approval_requested') this.cards.set(event.approval.id, event);
    if (event.type === 'approval_settled') this.cards.delete(event.id);
    // While the stored events are being read, live ones wait so the order stays right.
    if (this.held) return void this.held.push(event);
    const runId = this.current?.id;
    if (runId) this.post({ type: 'pipeline_event', runId, event });
  }

  private async sendReport(runId: string): Promise<void> {
    try {
      const report = await this.store.report(runId);
      if (report) {
        // Check it against the screen's own shape, so a mismatch is an error, not a blank wait.
        const view = reportViewSchema.safeParse(report);
        if (!view.success) throw new Error('The saved report does not fit the screen.');
        return this.post({ type: 'pipeline_report', runId, report: view.data });
      }
      // No readable report: a file that is there but damaged is an error, not "none".
      const damaged = await this.store.hasReportFile(runId);
      this.post({ type: 'pipeline_report', runId, ...(damaged && { failed: true }) });
    } catch (error) {
      this.options.log?.(error);
      this.post({ type: 'pipeline_report', runId, failed: true });
    }
  }

  /** report.md of this run, when it exists. */
  private async reportFile(runId: string): Promise<string | undefined> {
    const path = this.store.reportPath(runId);
    return (await this.options.fs.stat(path)) ? path : undefined;
  }

  private async openReport(runId: string): Promise<void> {
    try {
      const path = await this.reportFile(runId);
      if (!path) return this.notice('warning', NO_REPORT);
      if (!this.options.openFile) return this.notice('warning', OPEN_FAILED);
      await this.options.openFile(path);
    } catch (error) {
      this.fail(error, OPEN_FAILED);
    }
  }

  /** The command "Open Last Report": the newest run that has a report. */
  async openLastReport(): Promise<'opened' | 'none' | 'failed'> {
    try {
      for (const run of await this.store.list()) {
        const path = await this.reportFile(run.id);
        if (!path) continue;
        if (!this.options.openFile) return 'failed';
        await this.options.openFile(path);
        return 'opened';
      }
    } catch (error) {
      this.options.log?.(error);
      return 'failed';
    }
    return 'none';
  }

  private async sendList(): Promise<void> {
    try {
      const runs = (await this.store.list()).map((run) => ({
        id: run.id,
        requirement: run.requirement.slice(0, 500),
        status: run.status,
        startedAt: run.startedAt,
        ...(run.finishedAt !== undefined && { finishedAt: run.finishedAt }),
      }));
      this.post({ type: 'pipeline_runs', runs });
    } catch (error) {
      this.options.log?.(error);
      this.post({ type: 'pipeline_runs', runs: [], failed: true });
      this.notice('error', LIST_FAILED);
    }
  }

  private async sendAll(): Promise<void> {
    await this.sendList();
    const shown = this.current;
    if (shown) {
      this.postRun(shown);
      await this.replay(shown.id);
      for (const event of this.cards.values()) {
        this.post({ type: 'pipeline_event', runId: shown.id, event });
      }
    }
    if (this.pending) this.postGate(this.pending);
  }

  /**
   * A view that was reloaded has lost the events it saw, so the stored ones are sent
   * again; the screen fills its lanes from them like it did live. Only the newest
   * ones are sent, so a very long run cannot flood the view.
   */
  private async replay(runId: string): Promise<void> {
    const held: AgentEvent[] = [];
    this.held = held;
    try {
      const events = (await this.store.events(runId)).slice(-MAX_REPLAY);
      // Another run may have taken the screen while the file was read.
      if (this.current?.id !== runId) return;
      for (const event of events) this.post({ type: 'pipeline_event', runId, event });
      // What came live meanwhile, without what the file already had.
      for (const event of dropSeen(events, held))
        this.post({ type: 'pipeline_event', runId, event });
    } catch (error) {
      this.options.log?.(error);
    } finally {
      this.held = undefined;
    }
  }

  private notice(level: 'info' | 'warning' | 'error', text: string, fix?: string): void {
    const cut = (t: string) => (t.length > 2_000 ? `${t.slice(0, 1_999)}…` : t);
    this.post({
      type: 'pipeline_notice',
      level,
      text: cut(text),
      ...(fix && { fix: cut(fix) }),
    });
  }

  private fail(error: unknown, fallback = CRASHED): void {
    if (error instanceof AbortedError) return;
    if (error instanceof KarigarError) return this.notice('error', error.userMessage);
    this.options.log?.(error);
    this.notice('error', fallback);
  }

  private hide(text: string): string {
    return (this.options.redact ?? redact)(text);
  }
}
