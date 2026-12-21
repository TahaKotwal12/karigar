import { useEffect, useRef, useState } from 'react';
import type { SavedChat } from '../protocol';

export type SavedChats =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; list: readonly SavedChat[]; note?: string };

/** One line: the first thing asked, without the names of what was attached. */
export function shortTitle(title: string): string {
  const [words = ''] = title.split('📎');
  const line = (words.trim() ? words : title).replace(/\s+/g, ' ').trim();
  return line || 'Untitled chat';
}

export function when(then: number, now = Date.now()): string {
  const day = (time: number) => new Date(time).toDateString();
  const clock = new Date(then).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
  if (day(then) === day(now)) return `Today, ${clock}`;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (day(then) === yesterday.toDateString()) return `Yesterday, ${clock}`;
  const thisYear = new Date(then).getFullYear() === new Date(now).getFullYear();
  return new Date(then).toLocaleDateString([], {
    day: 'numeric',
    month: 'short',
    ...(!thisYear && { year: 'numeric' }),
  });
}

const Bin = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" fill="none">
    <path
      d="M4 7h16m-10 4v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

interface Props {
  chats: SavedChats;
  /** A run is going: opening another chat has to wait. */
  busy: boolean;
  onOpen(id: string): void;
  onDelete(id: string): void;
  onRetry(): void;
}

export function HistoryList({ chats, busy, onOpen, onDelete, onRetry }: Props) {
  /** The chat whose delete the user is being asked to confirm. */
  const [asking, setAsking] = useState<string>();
  /** The chat that was kept: its Delete button gets the cursor back. */
  const [kept, setKept] = useState<string>();
  const list = useRef<HTMLUListElement>(null);
  const none = useRef<HTMLParagraphElement>(null);
  const empty = chats.status === 'ready' && chats.list.length === 0;
  const deleted = useRef(false);
  useEffect(() => {
    if (empty && deleted.current) none.current?.focus();
  }, [empty]);

  if (chats.status === 'loading') {
    return (
      <p className="empty" role="status">
        Loading saved chats…
      </p>
    );
  }
  if (chats.status === 'failed') {
    return (
      <div className="empty" role="alert">
        <p>Could not load your saved chats.</p>
        <button type="button" onClick={onRetry}>
          Try again
        </button>
      </div>
    );
  }
  const note = chats.note && (
    <p className="note" role="alert">
      {chats.note}
    </p>
  );
  if (chats.list.length === 0) {
    return (
      <>
        {note}
        <p className="empty" ref={none} tabIndex={-1}>
          No saved chats yet. A chat is saved after your first message.
        </p>
      </>
    );
  }
  return (
    <>
      <h2 className="history-heading" id="saved-chats">
        Saved chats
      </h2>
      {note}
      {busy && (
        <p className="note" role="status">
          Karigar is working. Stop it before opening another chat.
        </p>
      )}
      <ul className="history" aria-labelledby="saved-chats" ref={list} tabIndex={-1}>
        {chats.list.map((chat) => (
          <li key={chat.id}>
            <button
              type="button"
              className="open"
              aria-label={`Open chat: ${shortTitle(chat.title)}`}
              title={shortTitle(chat.title)}
              disabled={busy}
              onClick={() => onOpen(chat.id)}
            >
              <span className="title">{shortTitle(chat.title)}</span>
              <time dateTime={new Date(chat.updatedAt).toISOString()}>
                {when(chat.updatedAt)}
              </time>
            </button>
            {asking === chat.id ? (
              <span className="confirm" role="group" aria-label="Delete this chat?">
                Delete for good?{' '}
                <button
                  type="button"
                  onClick={() => {
                    list.current?.focus();
                    deleted.current = true;
                    setAsking(undefined);
                    onDelete(chat.id);
                  }}
                >
                  Yes, delete
                </button>{' '}
                <button
                  type="button"
                  className="secondary"
                  autoFocus
                  onClick={() => {
                    setKept(chat.id);
                    setAsking(undefined);
                  }}
                >
                  Keep
                </button>
              </span>
            ) : (
              <button
                type="button"
                className="tool"
                title="Delete this chat"
                aria-label={`Delete chat: ${shortTitle(chat.title)}`}
                autoFocus={kept === chat.id}
                onClick={() => {
                  setKept(undefined);
                  setAsking(chat.id);
                }}
              >
                <Bin />
              </button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
