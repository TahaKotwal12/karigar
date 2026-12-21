import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Item } from '../protocol';
import { ApprovalCard, type Answer } from './ApprovalCard';
import { NoticeCard, ToolCard } from './Cards';
import { Markdown } from './Markdown';

interface Actions {
  onDecide(id: string, answer: Answer): void;
  onViewDiff(id: string): void;
}

/** Only this many of the newest items are drawn; older ones are one click away. */
export const PAGE = 100;
/** Closer than this to the bottom counts as "at the bottom". */
const NEAR_PX = 48;

function Entry({ item, ...actions }: { item: Item } & Actions) {
  if (item.kind === 'approval') return <ApprovalCard item={item} {...actions} />;
  if (item.kind === 'tool') return <ToolCard item={item} />;
  if (item.kind === 'notice') return <NoticeCard item={item} />;
  const user = item.role === 'user';
  return (
    <li className={`message ${item.role}`}>
      <span className="who">{user ? 'You' : 'Karigar'}</span>
      {/* What the user typed is shown exactly as typed. */}
      {user ? (
        <div className="text typed">{item.text}</div>
      ) : (
        <Markdown text={item.text} />
      )}
    </li>
  );
}

/**
 * Follows new words only while the reader is at the bottom. Scroll up and it
 * stays put, with a button to jump back down.
 */
function useStickyScroll(items: readonly Item[]) {
  const scroller = useRef<HTMLElement | null>(null);
  const stuck = useRef(true);
  const lastId = useRef<string | undefined>(undefined);
  const [behind, setBehind] = useState(false);

  const toBottom = () => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
    stuck.current = true;
    setBehind(false);
  };

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_PX;
    stuck.current = near;
    if (near) setBehind(false);
  };

  // Braces matter: React treats anything an effect returns as its clean-up.
  useLayoutEffect(() => {
    const last = items.at(-1);
    const sentByUser = last?.kind === 'message' && last.role === 'user';
    // What the user just sent is always worth showing.
    const fresh = last?.id !== lastId.current;
    lastId.current = last?.id;
    if (stuck.current || (sentByUser && fresh)) toBottom();
    else if (items.length > 0) setBehind(true);
  }, [items]);

  return { scroller, onScroll, behind, toBottom };
}

export function Transcript({
  items,
  loading,
  ...actions
}: {
  items: readonly Item[];
  loading: boolean;
} & Actions) {
  const [shown, setShown] = useState(PAGE);
  const { scroller, onScroll, behind, toBottom } = useStickyScroll(items);
  const hidden = Math.max(0, items.length - shown);
  // A new or shorter chat starts with the usual window again.
  useEffect(() => {
    if (items.length <= PAGE) setShown(PAGE);
  }, [items.length]);
  const heightBefore = useRef<number | undefined>(undefined);

  // Revealing older items must not push what the reader is looking at away.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && heightBefore.current !== undefined) {
      el.scrollTop += el.scrollHeight - heightBefore.current;
    }
    heightBefore.current = undefined;
  }, [shown, scroller]);

  const showEarlier = () => {
    heightBefore.current = scroller.current?.scrollHeight;
    setShown((now) => now + PAGE);
  };

  let body;
  if (items.length === 0) {
    body = loading ? (
      <p className="empty" role="status">
        Loading the chat…
      </p>
    ) : (
      <p className="empty">Ask Karigar about your code, or describe what to change.</p>
    );
  } else {
    body = (
      <>
        {hidden > 0 && (
          <button type="button" className="secondary earlier" onClick={showEarlier}>
            Show earlier messages ({hidden} more)
          </button>
        )}
        <ul className="transcript" aria-label="Conversation">
          {items.slice(hidden).map((item) => (
            <Entry key={item.id} item={item} {...actions} />
          ))}
        </ul>
      </>
    );
  }
  return (
    // Focusable, so the arrow keys can scroll the conversation.
    <main ref={scroller} onScroll={onScroll} aria-label="Messages" tabIndex={0}>
      {body}
      {behind && (
        <button type="button" className="jump" onClick={toBottom}>
          ↓ New messages
        </button>
      )}
    </main>
  );
}
