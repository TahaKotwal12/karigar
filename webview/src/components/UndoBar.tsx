import { useEffect, useRef, useState } from 'react';

/** Puts the folder back to before the last reply's changes, after a second click. */
export function UndoBar({ onUndo }: { onUndo: () => void }) {
  const [asking, setAsking] = useState(false);
  const keep = useRef<HTMLButtonElement>(null);
  const open = useRef<HTMLButtonElement>(null);
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    // The safe answer: one more key press must not undo anything.
    if (asking) keep.current?.focus();
    else if (closed) open.current?.focus();
  }, [asking, closed]);

  if (!asking) {
    return (
      <div className="actions undo">
        <button
          ref={open}
          type="button"
          className="secondary"
          onClick={() => setAsking(true)}
        >
          Undo last changes
        </button>
      </div>
    );
  }
  return (
    <div className="notice warning" role="alert">
      This puts the whole folder back to before Karigar’s last changes, including your own
      edits and any Pipeline changes since then.
      <div className="actions">
        <button type="button" onClick={onUndo}>
          Yes, undo
        </button>
        <button
          ref={keep}
          type="button"
          className="secondary"
          onClick={() => {
            setClosed(true);
            setAsking(false);
          }}
        >
          Keep changes
        </button>
      </div>
    </div>
  );
}
