import { useEffect, useRef, useState } from 'react';

interface Props {
  /** The snapshot taken before the run changed anything, when there is one. */
  startId?: string | undefined;
  checkpoints: { id: string; label: string }[];
  /** A run is working: files cannot be put back now. */
  busy: boolean;
  onRestore(checkpointId: string): void;
}

/** Go back to how the project was, after a second click. */
export function Checkpoints({ startId, checkpoints, busy, onRestore }: Props) {
  const [asking, setAsking] = useState<{ id: string; label: string }>();
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // The safe answer: one more key press must not overwrite anything.
    if (asking) keep.current?.focus();
  }, [asking]);
  const all = [
    ...(startId ? [{ id: startId, label: 'Before the run started' }] : []),
    ...checkpoints
      .filter((c) => c.id !== startId)
      .map((c, i) => ({
        id: c.id,
        // A checkpoint found after a reload has no name of its own.
        label:
          c.label === 'checkpoint'
            ? `Checkpoint ${i + 1}`
            : `Checkpoint ${i + 1}: ${c.label}`,
      })),
  ];
  if (all.length === 0) return null;
  return (
    <section className="checkpoints" aria-label="Checkpoints">
      <h3>Go back</h3>
      <p>
        Puts your files back as they were then. You are asked first, and again before any
        file is deleted.
      </p>
      <ul>
        {all.map((c) => (
          <li key={c.id}>
            <span>{c.label}</span>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              aria-label={`Restore: ${c.label}`}
              onClick={() => setAsking(c)}
            >
              Restore
            </button>
          </li>
        ))}
      </ul>
      {asking && !busy && (
        <div className="notice warning" role="alert">
          Restore “{asking.label}”? Files go back to that point, including your own edits
          since then.
          <div className="actions">
            <button
              type="button"
              onClick={() => {
                onRestore(asking.id);
                setAsking(undefined);
              }}
            >
              Yes, restore
            </button>
            <button
              ref={keep}
              type="button"
              className="secondary"
              onClick={() => setAsking(undefined)}
            >
              Keep my files
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
