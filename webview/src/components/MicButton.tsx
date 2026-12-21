import { useEffect, useState } from 'react';

/** How long the "speak now" line stays. */
const HINT_MS = 6000;

/** Asks Windows to start voice typing into the box that has the cursor. */
export function MicButton({ onPress }: { onPress(): void }) {
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (!asked) return;
    const timer = setTimeout(() => setAsked(false), HINT_MS);
    return () => clearTimeout(timer);
  }, [asked]);
  return (
    <>
      <button
        type="button"
        className="tool mic"
        aria-label="Speak your message"
        title="Speak your message (Windows voice typing, the same as Windows key + H)"
        aria-disabled={asked}
        onClick={() => {
          // Windows+H again would close voice typing just as it opens.
          if (asked) return;
          setAsked(true);
          onPress();
        }}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none">
          <path
            d="M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Zm-7 8a7 7 0 0 0 14 0m-7 7v3"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {asked && (
        <div className="picture-note" role="status">
          Starting voice typing: speak when the microphone bar appears.
        </div>
      )}
    </>
  );
}
