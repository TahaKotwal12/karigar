import { useEffect, useState } from 'react';
import type { Item } from '../protocol';

const NO_VOICE =
  'No voice is installed for reading. Add one in Windows Settings under Time and language, Speech.';

/** The reply as it should be heard: no code, no Markdown marks. */
export const spoken = (text: string) =>
  text
    .replace(/```[\s\S]*?(```|$)/g, ' (code) ')
    .replace(/\[([^[\]]{0,500})\]\([^()]{0,2000}\)/g, '$1')
    .replace(/^[\s|:-]+$/gm, ' ')
    .replace(/^\s*[#>|-]+/gm, ' ')
    .replace(/[*`|]/g, ' ')
    .replace(/ +([.,!?;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

const Speaker = ({ stop }: { stop: boolean }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none">
    <path
      d={
        stop
          ? 'M7 7h10v10H7z'
          : 'M4 9v6h4l5 4V5L8 9H4Zm13-1a6 6 0 0 1 0 8m2.5-11a10 10 0 0 1 0 14'
      }
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** Reads the last reply with a voice on this computer, so nothing is sent away. */
export function ReadAloud({ text }: { text?: string }) {
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState(false);
  const speech = 'speechSynthesis' in globalThis ? globalThis.speechSynthesis : undefined;

  // A new reply, a new chat or a closed panel: the old words stop.
  useEffect(() => {
    setReading(false);
    setProblem(false);
    return () => speech?.cancel();
  }, [text, speech]);

  // The list of voices is often empty the first time it is asked for.
  useEffect(() => {
    speech?.getVoices();
  }, [speech]);

  if (!speech) return null;

  const start = () => {
    const voices = speech.getVoices();
    const local = voices.filter((voice) => voice.localService);
    if (voices.length && !local.length) return setProblem(true);
    const language = navigator.language.slice(0, 2);
    const voice = local.find((v) => v.lang.startsWith(language)) ?? local[0];
    setProblem(false);
    speech.cancel();
    // One sentence at a time: some voices give up on long text.
    const parts = spoken(text ?? '')
      .split(/(?<=[.!?])\s+/)
      .filter(Boolean);
    parts.forEach((part, i) => {
      const words = new SpeechSynthesisUtterance(part);
      if (voice) words.voice = voice;
      if (i === parts.length - 1) words.onend = () => setReading(false);
      words.onerror = () => setReading(false);
      speech.speak(words);
    });
    setReading(parts.length > 0);
  };

  const label = reading ? 'Stop reading' : 'Read the last reply aloud';
  return (
    <>
      <button
        type="button"
        className="tool"
        aria-label={label}
        title={label}
        disabled={!text}
        onClick={() => {
          if (!reading) return start();
          speech.cancel();
          setReading(false);
        }}
      >
        <Speaker stop={reading} />
      </button>
      {problem && (
        <span className="notice warning" role="alert">
          {NO_VOICE}
        </span>
      )}
    </>
  );
}

export function lastReply(items: readonly Item[]): string | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item?.kind === 'message' && item.role === 'assistant') return item.text;
  }
  return undefined;
}
