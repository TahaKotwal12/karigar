import type { Item } from '../protocol';

export interface ChatSnapshot {
  items: readonly Item[];
  loading: boolean;
  running: boolean;
  waiting: boolean;
}

/** Longer replies are cut: the whole text is in the conversation. */
const MAX_SPOKEN = 600;
const WAITING = 'Karigar is waiting for your answer.';

/** Enough to speak from, however long the reply is. */
const MAX_READ = 100_000;

/** The marks of Markdown are noise when read aloud, and so is code. */
function speakable(text: string): string {
  const plain = text
    .slice(0, MAX_READ)
    .replace(/```[\s\S]*?(```|$)/g, ' (code block) ')
    // Only marks: "x > 5", "C#" and "2*3" keep their signs.
    .replace(/^\s{0,3}(#{1,6}|>)\s+/gm, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/`([^`\n]*)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length <= MAX_SPOKEN && text.length <= MAX_READ
    ? plain
    : `${plain.slice(0, MAX_SPOKEN)}… The rest is in the conversation.`;
}

/**
 * What was put at the end, if little else happened: a command and its answer can
 * arrive in one redraw, while a whole chat being swapped in is not news.
 */
function added(before: ChatSnapshot, now: ChatSnapshot): Item | undefined {
  const more = now.items.length - before.items.length;
  const kept = before.items.every((item, i) => now.items[i]?.id === item.id);
  return kept && more >= 1 && more <= 2 ? now.items.at(-1) : undefined;
}

function newApproval(before: ChatSnapshot, now: ChatSnapshot): string | undefined {
  // Typing redraws the screen too: nothing to look through then.
  if (before.items === now.items) return undefined;
  const known = new Set(before.items.map((item) => item.id));
  const asked = now.items.flatMap((item) =>
    item.kind === 'approval' && item.status === 'pending' && !known.has(item.id)
      ? [item.title]
      : [],
  );
  return asked.length ? `Approval needed: ${asked.join('. ')}.` : undefined;
}

/** The reply to the latest message of the user, once the run is over. */
function finished(now: ChatSnapshot): string {
  let reply: string | undefined;
  for (let i = now.items.length - 1; i >= 0 && reply === undefined; i -= 1) {
    const item = now.items[i];
    if (item?.kind !== 'message') continue;
    if (item.role === 'user') break;
    reply = item.text;
  }
  const said = reply
    ? `Karigar replied: ${speakable(reply)}`
    : 'Karigar finished working.';
  return now.waiting ? `${said} ${WAITING}` : said;
}

export function chatNews(before: ChatSnapshot, now: ChatSnapshot): string | undefined {
  if (now.loading) return undefined;
  const approval = newApproval(before, now);
  // Opening a chat is not news; a question that still waits in it is.
  if (approval || before.loading) return approval;
  if (before.running && !now.running) return finished(now);
  if (!before.running && now.running) return 'Karigar is working.';
  const item = before.items === now.items ? undefined : added(before, now);
  if (item?.kind === 'notice' && item.level === 'warning') {
    return `Warning: ${speakable(item.text)}`;
  }
  // A reply outside a run is the answer to a slash command.
  if (item?.kind === 'message' && item.role === 'assistant' && !now.running) {
    return `Karigar replied: ${speakable(item.text)}`;
  }
  if (!before.waiting && now.waiting && !now.running) return WAITING;
  return undefined;
}
