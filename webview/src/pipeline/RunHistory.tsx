import type { RunSummary } from '../pipelineProtocol';

const STATUS: Record<RunSummary['status'], string> = {
  planning: 'unfinished (planning)',
  awaiting_plan_approval: 'unfinished (waiting for plan approval)',
  running: 'unfinished (running)',
  awaiting_decision: 'unfinished (waiting for an answer)',
  verifying: 'unfinished (checking)',
  completed: '✓ completed',
  stopped: '■ stopped',
  failed: '✗ failed',
};

/** A run that stopped before its end can be picked up again. */
export const isUnfinished = (status: RunSummary['status']): boolean =>
  !['completed', 'stopped', 'failed'].includes(status);

/** "5 min ago": easier to read than a date; the date is the tooltip. */
export function age(from: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - from) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

interface Props {
  now: number;
  /** Undefined until the list has arrived. */
  runs: RunSummary[] | undefined;
  failed: boolean;
  /** A run is working or starting: nothing else can be resumed now. */
  busy: boolean;
  /** The run on screen that is working right now has its own controls. */
  workingId?: string | undefined;
  onResume(runId: string): void;
  onRefresh(): void;
}

/** Earlier runs, newest first. */
export function RunHistory({
  now,
  runs,
  failed,
  busy,
  workingId,
  onResume,
  onRefresh,
}: Props) {
  let body;
  if (failed) {
    body = (
      <div role="alert">
        <p>The list of earlier runs could not be read.</p>
        <button type="button" className="secondary" onClick={onRefresh}>
          Try again
        </button>
      </div>
    );
  } else if (!runs) {
    body = <p role="status">Loading earlier runs…</p>;
  } else if (runs.length === 0) {
    body = <p>No earlier runs yet. Your finished runs will be listed here.</p>;
  } else {
    body = (
      <ul className="history" aria-label="Earlier runs">
        {runs.map((run) => (
          <li key={run.id} className="history-run">
            <div className="requirement-text">{run.requirement}</div>
            <div className="meta">
              {STATUS[run.status]} ·{' '}
              <span title={new Date(run.startedAt).toLocaleString()}>
                {age(run.startedAt, now)}
              </span>
            </div>
            {isUnfinished(run.status) && run.id !== workingId && (
              <button
                type="button"
                className="secondary"
                disabled={busy}
                aria-label={`Resume run: ${run.requirement.slice(0, 80)}`}
                onClick={() => onResume(run.id)}
              >
                Resume
              </button>
            )}
          </li>
        ))}
      </ul>
    );
  }
  return (
    <details className="history-box">
      <summary>Earlier runs{runs ? ` (${runs.length})` : ''}</summary>
      {body}
    </details>
  );
}
