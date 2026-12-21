import { useAttachments } from './useAttachments';
import { useCallback, useEffect, useRef, useState } from 'react';
import * as z from 'zod';
import type { Bridge } from '../bridge';
import type { FileResults, SlashItem } from '../components/Menus';
import type { SavedChats } from '../components/HistoryList';
import {
  MAX_SUGGEST,
  itemSchema,
  parseToWebview,
  type ChatMode,
  type Status,
  type ToHost,
} from '../protocol';
import { MAX_INPUT } from '../protocol';
import { applyUpdate, type Item } from './transcript';

const savedSchema = z.object({ draft: z.string(), items: z.array(itemSchema) });

/** The type names every field, so a new one cannot be left behind unnoticed. */
function statusOf(from: Status): { [K in keyof Required<Status>]: Status[K] } {
  const { model, usage, context, waiting, auto, counts, mode, canUndo, trusted } = from;
  return { model, usage, context, waiting, auto, counts, mode, canUndo, trusted };
}

type Decision = Omit<Extract<ToHost, { type: 'decide' }>, 'type' | 'id'>;

export function useChat(bridge: Bridge) {
  const [saved] = useState(() => savedSchema.safeParse(bridge.getState()).data);
  const [items, setItems] = useState<Item[]>(saved?.items ?? []);
  const [draft, setDraft] = useState(saved?.draft ?? '');
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState<Status>({});
  const [loading, setLoading] = useState(true);
  const [files, setFiles] = useState<FileResults>({ status: 'loading' });
  const [chats, setChats] = useState<SavedChats>({ status: 'loading' });
  const [historyOpen, setHistoryOpen] = useState(false);
  /** Numbers the file searches, so a slow old answer cannot replace a newer one. */
  const attachments = useAttachments((images) =>
    bridge.post({ type: 'hold_pictures', images }),
  );
  // The listener below is made once, so it reaches the newest function through this.
  const pictureBox = useRef(attachments);
  pictureBox.current = attachments;
  const asked = useRef(0);
  const askedQuery = useRef('');
  /** The same for the Pipeline hint. */
  const hinted = useRef(0);
  const [hint, setHint] = useState<string>();
  const [commands, setCommands] = useState<SlashItem[]>([]);

  useEffect(() => {
    const stop = bridge.subscribe((data) => {
      const update = parseToWebview(data);
      if (!update) return;
      if (update.type === 'running' || update.type === 'state') {
        setRunning(update.running);
      }
      if (update.type === 'state') {
        setLoading(false);
        // A chat was opened or started: the list has done its job.
        if (!update.keepList) setHistoryOpen(false);
      }
      if (update.type === 'state' || update.type === 'status') {
        setStatus(statusOf(update));
      }
      if (update.type === 'files' && update.n === asked.current) {
        const query = askedQuery.current;
        setFiles(
          update.failed
            ? { status: 'failed', query }
            : { status: 'ready', query, files: update.files },
        );
      }
      if (update.type === 'slash_commands') setCommands(update.commands);
      if (update.type === 'mode_hint' && update.n === hinted.current) {
        setHint(update.reason);
      }
      if (update.type === 'sessions') {
        setChats(
          update.failed
            ? { status: 'failed' }
            : { status: 'ready', list: update.sessions, note: update.note },
        );
      }
      if (update.type === 'compose') {
        setDraft((now) => {
          const next = now ? `${now.trimEnd()}\n\n${update.text}` : update.text;
          // Never cut: half a quote would no longer count as quoted.
          return next.length > MAX_INPUT ? now : next;
        });
        document.querySelector<HTMLElement>('footer textarea')?.focus();
        return;
      }
      // Never over words typed since.
      if (update.type === 'rejected') {
        setDraft((now) => now || update.text);
        pictureBox.current.restore();
      }
      if (update.type === 'held_pictures') {
        return pictureBox.current.receive(update.images);
      }
      setItems((current) => applyUpdate(current, update));
    });
    bridge.post({ type: 'ready' });
    return stop;
  }, [bridge]);

  // Braces matter: React treats anything an effect returns as its clean-up.
  useEffect(() => {
    bridge.setState({ draft, items });
  }, [bridge, draft, items]);

  const searchFiles = useCallback(
    (query: string) => {
      asked.current += 1;
      // The host refuses a longer question, and would never answer it.
      askedQuery.current = query.slice(0, 200);
      setFiles({ status: 'loading' });
      bridge.post({ type: 'search_files', n: asked.current, query: askedQuery.current });
    },
    [bridge],
  );

  /** Forgets the hint and any answer still on its way: the text it was for is gone. */
  const clearHint = useCallback(() => {
    hinted.current += 1;
    setHint(undefined);
  }, []);

  const suggestMode = useCallback(
    (text: string) => {
      clearHint();
      // Short or empty text has nothing to judge.
      if (text.trim().split(/\s+/).length < 4) return;
      bridge.post({
        type: 'suggest_mode',
        n: hinted.current,
        text: text.slice(0, MAX_SUGGEST),
      });
    },
    [bridge, clearHint],
  );

  const loadChats = useCallback(() => {
    setChats({ status: 'loading' });
    bridge.post({ type: 'history' });
  }, [bridge]);

  return {
    items,
    draft,
    running,
    status,
    loading,
    files,
    chats,
    historyOpen,
    hint,
    commands,
    suggestMode,
    clearHint,
    setMode: (mode: ChatMode) => bridge.post({ type: 'set_mode', mode }),
    setDraft,
    searchFiles,
    loadChats,
    toggleHistory() {
      if (!historyOpen) loadChats();
      setHistoryOpen(!historyOpen);
    },
    openChat(id: string) {
      bridge.post({ type: 'open_session', id });
    },
    deleteChat(id: string) {
      bridge.post({ type: 'delete_session', id });
    },
    attachments,
    dictate: () => bridge.post({ type: 'voice_typing' }),
    send() {
      const text = draft.trim();
      if (!text || running || attachments.reading) return;
      bridge.post({ type: 'send', text, ...attachments.take() });
      setDraft('');
      setHistoryOpen(false);
    },
    stop: () => bridge.post({ type: 'stop' }),
    undo: () => bridge.post({ type: 'undo' }),
    newChat: () => bridge.post({ type: 'new_chat' }),
    openSettings: () => bridge.post({ type: 'open_settings' }),
    openPlugins: () => bridge.post({ type: 'open_plugins' }),
    decide: (id: string, answer: Decision) =>
      bridge.post({ type: 'decide', id, ...answer }),
    viewDiff: (id: string) => bridge.post({ type: 'view_diff', id }),
  };
}
