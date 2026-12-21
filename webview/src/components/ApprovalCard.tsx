import { useRef, useState } from 'react';
import type { Item } from '../protocol';

type Card = Extract<Item, { kind: 'approval' }>;

export interface Answer {
  approved: boolean;
  reason?: string;
  edited?: string;
  always?: boolean;
}

interface Props {
  item: Card;
  onDecide(id: string, answer: Answer): void;
  onViewDiff(id: string): void;
}

// Words as well as marks, so nothing depends on colour or shape alone.
const DONE = {
  approved: '✓ Approved',
  rejected: '✗ Rejected',
  cancelled: '– Cancelled (the run was stopped)',
} as const;

function Details({ item }: { item: Card }) {
  return (
    <>
      {item.path && <code className="target">{item.path}</code>}
      {item.command && (
        <pre className="command" aria-label="Exact command" tabIndex={0}>
          {item.command}
        </pre>
      )}
      {item.cwd && item.cwd !== '.' && <div>In folder: {item.cwd}</div>}
      {item.reason && <div className="why">Why you are asked: {item.reason}</div>}
      {item.diff !== undefined && (
        <details>
          <summary>
            Changes (+{item.added ?? 0} −{item.removed ?? 0})
          </summary>
          <pre tabIndex={0}>{item.diff}</pre>
        </details>
      )}
    </>
  );
}

export function ApprovalCard({ item, onDecide, onViewDiff }: Props) {
  const [mode, setMode] = useState<'idle' | 'rejecting' | 'editing'>('idle');
  // Which button to come back to after "Back". A new card takes no focus, so a
  // stray Enter can never approve something.
  const [left, setLeft] = useState<'rejecting' | 'editing'>();
  const card = useRef<HTMLLIElement>(null);
  const back = () => {
    setLeft(mode === 'idle' ? undefined : mode);
    setMode('idle');
  };
  const [reason, setReason] = useState('');
  const [text, setText] = useState(item.editable ?? '');
  const [always, setAlways] = useState(false);
  const answer = (a: Answer) => {
    // The buttons are about to go: the card keeps the cursor.
    card.current?.focus();
    onDecide(item.id, a);
  };
  const pending = item.status === 'pending';

  return (
    <li
      ref={card}
      tabIndex={-1}
      className={`approval ${item.status}`}
      role="group"
      aria-label={`${pending ? 'Approval needed' : 'Approval'}: ${item.title}`}
    >
      <strong>{item.title}</strong>
      <Details item={item} />
      {!pending && (
        <div className="outcome" role="status">
          {DONE[item.status as keyof typeof DONE]}
          {item.note ? ` — ${item.note}` : ''}
        </div>
      )}
      {pending && mode === 'idle' && (
        <>
          {item.always && (
            <label className="always">
              <input
                type="checkbox"
                checked={always}
                onChange={(event) => setAlways(event.target.checked)}
              />{' '}
              {item.always}
            </label>
          )}
          <div className="actions">
            <button type="button" onClick={() => answer({ approved: true, always })}>
              Approve
            </button>
            <button
              type="button"
              className="secondary"
              autoFocus={left === 'rejecting'}
              onClick={() => setMode('rejecting')}
            >
              Reject
            </button>
            {item.what === 'write' && (
              <button type="button" className="link" onClick={() => onViewDiff(item.id)}>
                View diff
              </button>
            )}
            {item.editable !== undefined && (
              <button
                type="button"
                className="link"
                autoFocus={left === 'editing'}
                onClick={() => setMode('editing')}
              >
                Edit then approve
              </button>
            )}
          </div>
        </>
      )}
      {pending && mode === 'rejecting' && (
        <div className="actions">
          <input
            autoFocus
            type="text"
            aria-label="Reason for rejecting (optional, sent to the model)"
            placeholder="Reason (optional): the model will read it"
            value={reason}
            maxLength={1000}
            onChange={(event) => setReason(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                answer({ approved: false, reason });
              }
              if (event.key === 'Escape') back();
            }}
          />
          <button type="button" onClick={() => answer({ approved: false, reason })}>
            Send rejection
          </button>
          <button type="button" className="secondary" onClick={back}>
            Back
          </button>
        </div>
      )}
      {pending && mode === 'editing' && (
        <>
          <textarea
            autoFocus
            aria-label="The new text of the file. Change it, then approve."
            onKeyDown={(event) => {
              if (event.key === 'Escape') back();
            }}
            rows={10}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <div className="actions">
            <button
              type="button"
              onClick={() => answer({ approved: true, edited: text })}
            >
              Approve edited text
            </button>
            <button type="button" className="secondary" onClick={back}>
              Back
            </button>
          </div>
        </>
      )}
    </li>
  );
}
