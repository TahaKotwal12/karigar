import { useState } from 'react';
import type { ReportView } from '../pipelineProtocol';
import type { ReportState } from '../state/pipelineView';

// Words as well as marks, so nothing depends on colour alone.
const BADGE: Record<ReportView['verdict'], string> = {
  VERIFIED: '✅ VERIFIED',
  PARTIAL: '🟡 PARTIAL',
  UNVERIFIED: '🔴 UNVERIFIED',
  FAILED: '❌ FAILED',
};

interface Props {
  state: ReportState | undefined;
  /** The run is still working, so its report cannot exist yet. */
  working: boolean;
  onRetry(): void;
  onOpen(): void;
}

function useCopy(text: string) {
  const [result, setResult] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setResult('copied');
    } catch {
      setResult('failed');
    }
  };
  return { result, copy };
}

function Ready({ report, onOpen }: { report: ReportView; onOpen(): void }) {
  const { result, copy } = useCopy(report.summary);
  const cost =
    report.usage.costUsd === null
      ? 'price unknown'
      : `$${report.usage.costUsd.toFixed(4)}`;
  return (
    <section
      className={`report ${report.verdict.toLowerCase()}`}
      aria-label="Proof report"
    >
      <h2>Verdict: {BADGE[report.verdict]}</h2>
      <p>{report.verdictReason}</p>
      <h3>Summary</h3>
      <p className="summary">{report.summary}</p>
      <div className="actions">
        <button type="button" onClick={() => void copy()}>
          Copy summary
        </button>
        <button type="button" className="secondary" onClick={onOpen}>
          Open Markdown
        </button>
      </div>
      {result === 'copied' && <p role="status">Summary copied.</p>}
      {result === 'failed' && (
        <p role="alert">
          The summary could not be copied. Select the text and copy it yourself.
        </p>
      )}
      <h3>Tasks</h3>
      <table>
        <thead>
          <tr>
            <th scope="col">Task</th>
            <th scope="col">Result</th>
            <th scope="col">Attempts</th>
            <th scope="col">Reviewer</th>
          </tr>
        </thead>
        <tbody>
          {report.tasks.map((t) => (
            <tr key={t.id}>
              <td>{t.title}</td>
              <td>{t.status}</td>
              <td>{t.attempts}</td>
              <td>{t.reviewer ?? 'n/a'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>Files changed</h3>
      {report.files.length === 0 ? (
        <p>No file changes were recorded.</p>
      ) : (
        <ul>
          {report.files.map((f) => (
            <li key={f.path}>
              {f.path} (+{f.added} −{f.removed})
            </li>
          ))}
        </ul>
      )}
      <h3>Warnings</h3>
      {report.warnings.length === 0 ? (
        <p>No warnings.</p>
      ) : (
        <ul>
          {report.warnings.map((w, i) => (
            <li key={`${i}:${w.message}`}>
              {w.kind}: {w.message}
            </li>
          ))}
        </ul>
      )}
      <p>
        Used {report.usage.tokens.toLocaleString('en-US')} tokens · {cost}
        {report.usage.estimated ? ' (estimated)' : ''}
      </p>
      <details>
        <summary>Full diff</summary>
        <pre tabIndex={0}>{report.diff || 'No diff was available.'}</pre>
        {report.diffTruncated && <p>The diff was cut because it is very long.</p>}
      </details>
    </section>
  );
}

/** The proof report of the run on screen. */
export function ReportTab({ state, working, onRetry, onOpen }: Props) {
  if (!state || state.state === 'loading')
    return <p role="status">Loading the report…</p>;
  if (state.state === 'failed')
    return (
      <div role="alert">
        <p>The report could not be read.</p>
        <button type="button" className="secondary" onClick={onRetry}>
          Try again
        </button>
      </div>
    );
  if (state.state === 'missing')
    return (
      <div role="status">
        <p>
          {working
            ? 'The report is written when the run ends.'
            : 'This run has no report.'}
        </p>
        <button type="button" className="secondary" onClick={onRetry}>
          Check again
        </button>
      </div>
    );
  return state.data ? <Ready report={state.data} onOpen={onOpen} /> : null;
}
