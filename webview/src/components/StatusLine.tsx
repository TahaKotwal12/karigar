import type { Status } from '../protocol';

/** The quiet line under the message box: which model, and what was approved. */
export function StatusLine({ status }: { status: Status }) {
  const { counts } = status;
  return (
    <div className="status-line">
      <span title="Model">
        <span className="sr-only">Model: </span>
        {status.model ?? 'no model set up'}
      </span>
      {counts && counts.approved + counts.rejected + counts.auto > 0 && (
        <span title="Approvals in this chat">
          approved {counts.approved} · rejected {counts.rejected} · automatic{' '}
          {counts.auto}
        </span>
      )}
    </div>
  );
}
