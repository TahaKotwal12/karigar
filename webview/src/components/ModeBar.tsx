import type { ChatMode } from '../protocol';

const MODES: ReadonlyArray<{ mode: ChatMode; label: string; title: string }> = [
  {
    mode: 'ask',
    label: 'Ask',
    title: 'Answers questions. Cannot change files or run commands.',
  },
  {
    mode: 'act',
    label: 'Act',
    title: 'One agent that edits files and runs commands, with your approval.',
  },
  {
    mode: 'pipeline',
    label: 'Pipeline',
    title: 'A team that plans, tests, builds and checks, then shows proof.',
  },
];

export function ModeSelector({
  mode,
  trusted,
  onChange,
}: {
  mode: ChatMode;
  trusted: boolean;
  onChange(mode: ChatMode): void;
}) {
  return (
    <nav className="modes" aria-label="Mode">
      {MODES.map(({ mode: m, label, title }) => {
        // Untrusted folder: only Ask works, so the others are shown but off.
        const off = !trusted && m !== 'ask';
        return (
          <button
            key={m}
            type="button"
            className="secondary"
            aria-pressed={mode === m}
            disabled={off}
            title={off ? 'Trust this folder to use this mode.' : title}
            onClick={() => onChange(m)}
          >
            {label}
          </button>
        );
      })}
    </nav>
  );
}

/** Shown while the folder is not trusted. */
export function TrustBanner() {
  return (
    <div className="notice warning" role="alert">
      This folder is not trusted, so only Ask mode works. Ask can read your files but
      cannot change them or run commands.
      <div className="fix">
        What to do: trust the folder with the banner at the top of VS Code to use Act and
        Pipeline.
      </div>
    </div>
  );
}

/** "This looks big": a suggestion the person can ignore. */
export function PipelineHint({
  reason,
  onUse,
  onDismiss,
}: {
  reason: string;
  onUse(): void;
  onDismiss(): void;
}) {
  return (
    <div className="notice hint" role="status">
      {reason}
      <div className="actions">
        <button type="button" onClick={onUse}>
          Use Pipeline
        </button>
        <button type="button" className="secondary" onClick={onDismiss}>
          Not now
        </button>
      </div>
    </div>
  );
}
