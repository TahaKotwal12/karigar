import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MAX_INPUT } from '../protocol';
import { findMention, findSlash, insertMention } from '../state/mention';
import type { Attachments } from '../state/useAttachments';
import { AttachButton, AttachmentList } from './Attachments';
import { MicButton } from './MicButton';
import { ReadAloud } from './ReadAloud';
import {
  MENTION_LIST,
  MentionMenu,
  optionId,
  SLASH_LIST,
  SlashMenu,
  slashMatches,
  slashOptionId,
  type FileResults,
  type SlashItem,
} from './Menus';

interface Props {
  /** The Pipeline has its own box: only the mode switch stays here. */
  hidden: boolean;
  /** The mode switch, shown beside Send. */
  modes: ReactNode;
  /** The line under the box. */
  below: ReactNode;
  /** Karigar's last reply, for reading aloud. */
  reply?: string;
  /** Pictures and files to go with the next message. */
  attachments: Attachments;
  draft: string;
  running: boolean;
  waiting: boolean;
  /** The slash commands the host knows. */
  commands: readonly SlashItem[];
  /** What the host found for the "@word" being typed. */
  results: FileResults;
  onChange(draft: string): void;
  onSend(): void;
  onStop(): void;
  onDictate(): void;
  onSearch(query: string): void;
}

/** Waits for a pause in typing before asking the host. */
const SEARCH_DELAY_MS = 120;

export function InputBox({
  hidden,
  modes,
  below,
  attachments,
  reply,
  draft,
  running,
  waiting,
  commands,
  results: found,
  ...on
}: Props) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  /** The "@" the user closed the menu on; it stays closed until they type on. */
  const [closedAt, setClosedAt] = useState<string>();
  const mention = findMention(draft, caret);
  const key = mention && `${mention.start}:${mention.query}`;
  const open = mention !== undefined && closedAt !== key;
  const typedSlash = !mention ? findSlash(draft, caret) : undefined;
  const slash = closedAt === `/${typedSlash}` ? undefined : typedSlash;
  // Emptied or sent: the next "/" or "@" shows its list again.
  const plain = !mention && typedSlash === undefined;
  useEffect(() => {
    if (plain) setClosedAt(undefined);
  }, [plain]);
  const slashList = slash === undefined ? [] : slashMatches(commands, slash);
  // A typed name that already is a whole command is sent, not completed again.
  const slashChoosable =
    slashList.length > 0 && !slashList.some(({ name }) => name === slash?.toLowerCase());
  const [slashPicked, setSlashActive] = useState(0);
  // The list may have got shorter since the last key press.
  const slashActive = Math.min(slashPicked, Math.max(0, slashList.length - 1));
  useEffect(() => {
    setSlashActive(0);
  }, [slash]);
  // An answer to an older question is not shown, and cannot be picked.
  const results: FileResults =
    found.status !== 'loading' && found.query !== mention?.query
      ? { status: 'loading' }
      : found;
  const files = results.status === 'ready' ? results.files : [];
  const choosable = open && files.length > 0;

  const query = open && !hidden ? mention.query : undefined;
  const { onSearch } = on;
  useEffect(() => {
    if (query === undefined) return;
    const timer = setTimeout(() => onSearch(query), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [query, onSearch]);

  // A new list starts at its first name.
  useEffect(() => {
    setActive(0);
  }, [found]);

  const pick = (path: string) => {
    if (!mention) return;
    const next = insertMention(draft, caret, mention, path);
    on.onChange(next.text);
    setCaret(next.caret);
    // The caret moves after React has put the new text in the box.
    requestAnimationFrame(() => box.current?.setSelectionRange(next.caret, next.caret));
  };

  const pickSlash = (name: string) => {
    const text = `/${name} `;
    on.onChange(text);
    setCaret(text.length);
    requestAnimationFrame(() => box.current?.setSelectionRange(text.length, text.length));
  };

  const asked = waiting && !running;
  return (
    <footer>
      {!hidden && running && <div className="working">Working…</div>}
      {!hidden && asked && (
        <div className="working">Karigar is waiting for your answer.</div>
      )}
      {!hidden && open && <MentionMenu results={results} active={active} onPick={pick} />}
      {!hidden && slash !== undefined && (
        <SlashMenu
          commands={commands}
          typed={slash}
          active={slashActive}
          onPick={pickSlash}
        />
      )}
      {!hidden && (
        <AttachmentList
          attachments={attachments}
          onRemoved={() => box.current?.focus()}
        />
      )}
      <div className="composer">
        {!hidden && (
          <div className="typing">
            <textarea
              ref={box}
              title="Enter sends. Shift+Enter adds a line."
              aria-label="Message to Karigar"
              aria-haspopup={open || slashChoosable ? 'listbox' : undefined}
              aria-controls={
                choosable ? MENTION_LIST : slashChoosable ? SLASH_LIST : undefined
              }
              aria-activedescendant={
                choosable
                  ? optionId(active)
                  : slashChoosable
                    ? slashOptionId(slashActive)
                    : undefined
              }
              placeholder={
                asked
                  ? 'Type your answer.'
                  : 'Describe a change. Enter sends, @ adds a file, / lists commands.'
              }
              rows={3}
              onPaste={(event) => {
                const clip = event.clipboardData;
                // Words copied from an office program also carry a picture of them.
                if (clip?.getData?.('text/plain')) return;
                const files = [...(clip?.files ?? [])];
                if (!files.length) return;
                event.preventDefault();
                void attachments.add(files);
              }}
              onDragOver={(event) => {
                if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
              }}
              onDrop={(event) => {
                const files = [...(event.dataTransfer?.files ?? [])];
                if (!files.length) return;
                event.preventDefault();
                void attachments.add(files);
              }}
              maxLength={MAX_INPUT}
              value={draft}
              onChange={(event) => {
                on.onChange(event.target.value);
                setCaret(event.target.selectionStart);
              }}
              onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Escape' && (open || slash !== undefined)) {
                  setClosedAt(open ? key : `/${slash}`);
                  return event.preventDefault();
                }
                if (choosable && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                  event.preventDefault();
                  const step = event.key === 'ArrowDown' ? 1 : files.length - 1;
                  return setActive((now) => (now + step) % files.length);
                }
                if (
                  slashChoosable &&
                  (event.key === 'ArrowDown' || event.key === 'ArrowUp')
                ) {
                  event.preventDefault();
                  const step = event.key === 'ArrowDown' ? 1 : slashList.length - 1;
                  return setSlashActive((now) => (now + step) % slashList.length);
                }
                const command = slashChoosable ? slashList[slashActive] : undefined;
                if (command && (event.key === 'Enter' || event.key === 'Tab')) {
                  event.preventDefault();
                  return pickSlash(command.name);
                }
                const chosen = choosable ? files[active] : undefined;
                if (
                  chosen !== undefined &&
                  (event.key === 'Enter' || event.key === 'Tab')
                ) {
                  event.preventDefault();
                  return pick(chosen);
                }
                // Enter while an input method is composing picks a word, not "send".
                if (event.key !== 'Enter' || event.shiftKey) return;
                event.preventDefault();
                on.onSend();
              }}
            />
            <MicButton
              onPress={() => {
                // Windows types wherever the cursor is, so it goes in the box first.
                box.current?.focus();
                on.onDictate();
              }}
            />
          </div>
        )}
        <div className="toolbar">
          {modes}
          <div className="tools">
            {!hidden && <ReadAloud text={running ? undefined : reply} />}
            {!hidden && <AttachButton attachments={attachments} />}
            {hidden ? null : running ? (
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  // This button is about to go: the cursor must not be lost with it.
                  box.current?.focus();
                  on.onStop();
                }}
              >
                Stop
              </button>
            ) : (
              <button
                type="button"
                disabled={!draft.trim() || attachments.reading}
                onClick={() => {
                  box.current?.focus();
                  on.onSend();
                }}
              >
                Send
              </button>
            )}
          </div>
        </div>
      </div>
      {below}
    </footer>
  );
}
