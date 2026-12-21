import type { Status } from '../protocol';

/** Line drawings on a 16x16 grid; the button's name says what each one does. */
const ICONS = {
  History: 'M2.5 8a5.5 5.5 0 1 0 1.7-4M2.5 2.5V5H5M8 5v3.2l2 1.3',
  'New chat': 'M8 3v10M3 8h10',
  'Plug-ins': 'M6 2v3M10 2v3M4.5 5h7v2.5a3.5 3.5 0 0 1-7 0zM8 11v3',
  Settings:
    'M2 5h7M12 5h2M2 11h2M7 11h7M10.5 3.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM5.5 9.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
} as const;

function IconButton({
  name,
  pressed,
  onClick,
}: {
  name: keyof typeof ICONS;
  pressed?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="icon"
      aria-label={name}
      title={name}
      aria-pressed={pressed}
      onClick={onClick}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={ICONS[name]} />
      </svg>
    </button>
  );
}

export function Header({
  status,
  historyOpen,
  onNew,
  onHistory,
  onPlugins,
  onSettings,
}: {
  status: Status;
  historyOpen: boolean;
  onNew: () => void;
  onHistory: () => void;
  onPlugins: () => void;
  onSettings: () => void;
}) {
  return (
    <header>
      <h1>Karigar</h1>
      <IconButton name="New chat" onClick={onNew} />
      <IconButton name="History" pressed={historyOpen} onClick={onHistory} />
      <IconButton name="Plug-ins" onClick={onPlugins} />
      <IconButton name="Settings" onClick={onSettings} />
      {status.auto && status.auto.length > 0 && (
        <span className="chip warn" role="status" title="These go ahead without asking">
          Auto-approve ON: {status.auto.join(', ')}
        </span>
      )}
    </header>
  );
}
