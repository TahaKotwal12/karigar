import { useEffect, useRef, useState } from 'react';
import { Announcer, useNews } from '../a11y/Announcer';
import { BANNER, pipelineNews } from '../a11y/pipelineNews';
import type { Bridge } from '../bridge';
import type { PipelineToHost } from '../pipelineProtocol';
import type { Answer as Approval } from '../components/ApprovalCard';
import { usePipeline } from '../state/usePipeline';
import type { PipelineView } from '../state/pipelineView';
import { Checkpoints } from './Checkpoints';
import { GateCard } from './GateCard';
import { Entry, LaneDetail } from './LaneDetail';
import { PlanGate } from './PlanGate';
import { RequirementBox } from './RequirementBox';
import { ReportTab } from './ReportTab';
import { RunHistory } from './RunHistory';
import { LaneButton, ROLE, TaskStepper } from './TaskStepper';
import { TotalsBar } from './TotalsBar';

function selectedLane(view: PipelineView, selected: string | undefined) {
  if (selected === 'planner') return { title: ROLE.planner, lane: view.planner };
  if (selected === 'final') return { title: ROLE.final, lane: view.final };
  const [taskId, name] = (selected ?? '').split(':');
  const task = view.tasks.find((t) => t.id === taskId);
  const lane = task && name ? task.lanes[name as keyof typeof task.lanes] : undefined;
  return task && lane ? { title: `${task.title}: ${ROLE[lane.name]}`, lane } : undefined;
}

export function PipelineScreen({ bridge }: { bridge: Bridge<PipelineToHost> }) {
  const { view, now, post, start, answer, sent, stop, requestReport } =
    usePipeline(bridge);
  const [selected, setSelected] = useState<string>();
  const [tab, setTab] = useState<'run' | 'report'>('run');
  const { phase, gate, run } = view;
  const news = useNews(view, pipelineNews);
  const screen = useRef<HTMLElement>(null);
  // An answered question disappears or is switched off: keep the cursor here.
  const stay = () => screen.current?.focus();
  const reply: typeof answer = (decision) => {
    stay();
    answer(decision);
  };
  const showReport = tab === 'report' && !!run;
  // The report is asked for when the tab opens and again when the run's status changes
  // (a report appears the moment a run ends).
  const runId = run?.id;
  const runStatus = run?.status;
  useEffect(() => {
    if (tab === 'report' && runId) requestReport(runId);
  }, [tab, runId, runStatus, requestReport]);
  const actions = {
    onDecide: (id: string, a: Approval) => {
      stay();
      post({ type: 'pipeline_decide', id, ...a });
    },
    onViewDiff: (id: string) => post({ type: 'pipeline_view_diff', id }),
  };
  const detail = selectedLane(view, selected);
  const plan =
    gate?.kind === 'plan_approval' && phase === 'paused' ? run?.plan : undefined;
  const failedTask =
    gate?.kind === 'task_failed'
      ? view.tasks.find((t) => t.id === gate.data.taskId)
      : undefined;
  const canStart = ['empty', 'completed', 'stopped', 'failed'].includes(phase);
  const pending = view.approvals;
  const busy = view.active || view.starting;
  const resume = (runId: string) => {
    stay();
    post({ type: 'pipeline_resume', runId });
  };

  return (
    <main className="pipeline" aria-label="Pipeline" ref={screen} tabIndex={-1}>
      <Announcer news={news} />
      {run && <TotalsBar view={view} now={now} />}
      {run && (
        <nav className="modes" aria-label="Pipeline view">
          {(['run', 'report'] as const).map((t) => (
            <button
              key={t}
              type="button"
              className="secondary"
              aria-pressed={tab === t}
              onClick={() => setTab(t)}
            >
              {t === 'run' ? 'Run' : 'Report'}
            </button>
          ))}
        </nav>
      )}
      {view.notice && (
        <div className={`notice ${view.notice.level}`} role="alert">
          {view.notice.text}
          {view.notice.fix && <div className="fix">What to do: {view.notice.fix}</div>}
        </div>
      )}
      {/* A saved run may end in the middle of a pause: then nothing is waiting. */}
      {view.active && view.pause && (
        <div className="notice info" role="status">
          {view.pause}
        </div>
      )}
      {showReport && run && (
        <ReportTab
          state={view.report?.runId === run.id ? view.report : undefined}
          working={view.active}
          onRetry={() => requestReport(run.id)}
          onOpen={() => post({ type: 'pipeline_open_report', runId: run.id })}
        />
      )}
      {/* Kept (only hidden) while the report is shown, so a plan being edited is not lost. */}
      <div className="run-tab" hidden={showReport}>
        {phase === 'loading' && <p role="status">Starting the run…</p>}
        {BANNER[phase] && <p className={`banner ${phase}`}>{BANNER[phase]}</p>}
        {view.active && (
          <button
            type="button"
            className="secondary"
            onClick={() => {
              stay();
              stop();
            }}
          >
            Stop run
          </button>
        )}
        {phase === 'interrupted' && run && (
          <button type="button" disabled={busy} onClick={() => resume(run.id)}>
            Resume this run
          </button>
        )}
        {phase === 'empty' && (
          <div className="intro">
            <p>A small AI team that checks its own work. Describe what you want below.</p>
            <ol aria-label="How Pipeline works">
              <li>It shows you a plan and waits for your OK.</li>
              <li>It writes the tests first, then the code.</li>
              <li>Your computer runs the tests, so you see real results.</li>
              <li>A fresh reviewer checks the change, then you get a report.</li>
            </ol>
            <p>For a small change, use Act. It is quicker.</p>
          </div>
        )}
        {view.warnings.length > 0 && (
          <ul className="warnings" aria-label="Warnings">
            {view.warnings.map((w, i) => (
              <li key={`${i}:${w.kind}:${w.message}`} className="notice warning">
                Warning: {w.message}
              </li>
            ))}
          </ul>
        )}
        {plan && gate && (
          <PlanGate
            key={run?.id}
            plan={plan}
            ready={gate.gateId !== undefined}
            sent={sent}
            onApprove={(next) =>
              reply({ action: 'approve', ...(next && { plan: next }) })
            }
            onCancel={() => reply({ action: 'cancel' })}
          />
        )}
        {gate && !plan && phase === 'paused' && (
          <GateCard
            key={`${gate.kind}:${String(gate.data.taskId)}`}
            gate={gate}
            task={failedTask}
            sent={sent}
            onAnswer={reply}
          />
        )}
        {pending.length > 0 && (
          <ul className="items pending-approvals" aria-label="Waiting for your approval">
            {pending.map((item) => (
              <Entry key={item.id} item={item} {...actions} />
            ))}
          </ul>
        )}
        {view.planner.runs > 0 && (
          <LaneButton
            lane={view.planner}
            now={now}
            label={ROLE.planner}
            selected={selected === 'planner'}
            onSelect={() => setSelected('planner')}
          />
        )}
        {view.tasks.length > 0 && !plan && (
          <TaskStepper
            tasks={view.tasks}
            now={now}
            selected={selected}
            onSelect={setSelected}
          />
        )}
        {view.final.runs > 0 && (
          <LaneButton
            lane={view.final}
            now={now}
            label={ROLE.final}
            selected={selected === 'final'}
            onSelect={() => setSelected('final')}
          />
        )}
        {detail && <LaneDetail {...detail} now={now} {...actions} />}
        {run && ['completed', 'stopped', 'failed', 'interrupted'].includes(phase) && (
          <Checkpoints
            startId={run.startCheckpoint}
            checkpoints={view.checkpoints}
            busy={busy}
            onRestore={(checkpointId) => {
              stay();
              post({ type: 'pipeline_restore', runId: run.id, checkpointId });
            }}
          />
        )}
        {(canStart || phase === 'loading') && (
          <RequirementBox
            busy={phase === 'loading'}
            onStart={(requirement) => {
              stay();
              start(requirement);
            }}
          />
        )}
        <RunHistory
          now={now}
          runs={view.runs}
          failed={view.runsFailed}
          busy={busy}
          workingId={view.active ? view.runId : undefined}
          onResume={resume}
          onRefresh={() => post({ type: 'pipeline_list' })}
        />
      </div>
    </main>
  );
}
