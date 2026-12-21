import { useEffect, useRef, useState } from 'react';

/**
 * Says what just changed. `tell` compares the screen before and after, and
 * returns the sentence to read out, or nothing.
 */
export function useNews<T>(now: T, tell: (before: T, now: T) => string | undefined) {
  const before = useRef(now);
  const [news, setNews] = useState({ n: 0, text: '' });
  useEffect(() => {
    const text = tell(before.current, now);
    before.current = now;
    if (text) setNews(({ n }) => ({ n: n + 1, text }));
  });
  return news;
}

/**
 * Heard by screen readers, not seen. The box is always on the page, because a
 * live region that appears together with its words is often not read.
 */
export function Announcer({ news }: { news: { n: number; text: string } }) {
  return (
    <div className="sr-only announcer" aria-live="polite" aria-atomic="true">
      {/* A new element each time, so the same sentence is read again. */}
      <span key={news.n}>{news.text}</span>
    </div>
  );
}
