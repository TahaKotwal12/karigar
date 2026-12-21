/** Shown instead of sending, when a request in Ask mode needs changes. */
export function ActOffer({
  onSwitch,
  onAsk,
}: {
  onSwitch: () => void;
  onAsk: () => void;
}) {
  return (
    // Announced but not focused, so a second Enter cannot agree by accident.
    <div className="notice hint" role="status">
      Ask mode only reads. Switch to Act so Karigar can do this? Your approval settings
      still apply.
      <div className="actions">
        <button type="button" onClick={onSwitch}>
          Switch to Act and send
        </button>
        <button type="button" className="secondary" onClick={onAsk}>
          Just answer in Ask
        </button>
      </div>
    </div>
  );
}
