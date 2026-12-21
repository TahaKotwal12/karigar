import { useState } from 'react';

/** Where a run begins: say what you want built, then start. */
export function RequirementBox({
  busy,
  onStart,
}: {
  busy: boolean;
  onStart(requirement: string): void;
}) {
  const [text, setText] = useState('');
  const ok = text.trim() !== '' && !busy;
  const submit = () => {
    if (!ok) return;
    // The text stays: if the start is refused, nothing typed is lost.
    onStart(text.trim());
  };
  return (
    <form
      className="requirement"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <label>
        What should be built?
        <textarea
          rows={4}
          maxLength={100_000}
          value={text}
          disabled={busy}
          placeholder="For example: add a /health endpoint that returns the version"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              submit();
            }
          }}
        />
      </label>
      <button type="submit" disabled={!ok}>
        Start pipeline
      </button>
    </form>
  );
}
