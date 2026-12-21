/** Cutting a conversation down without breaking its structure. */
import type { Block, Message } from '../types';

/** Keeps both ends: errors and closing markers are usually at the end. */
export function cutMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.ceil(max * 0.6);
  const left = text.length - max;
  // Not half of a two-part character at either edge.
  const start = text.slice(0, head).replace(/[\uD800-\uDBFF]$/, '');
  const end = text.slice(-(max - head)).replace(/^[\uDC00-\uDFFF]/, '');
  return `${start}\n[... ${left} characters left out ...]\n${end}`;
}

const ATTACHMENT = /<untrusted_data id="([^"\n]*)"[\s\S]*?<\/untrusted_data id="\1">/g;

/**
 * For text that may hold attached files: a cut through one would leave file text
 * outside its "this is data" wrapper, so whole attachments go first.
 */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  return cutMiddle(text.replace(ATTACHMENT, '[an attached file was left out]'), max);
}

/** Long strings inside a tool call, such as the body of a written file. */
function cutInput(input: unknown, max: number): unknown {
  if (typeof input === 'string') return cutMiddle(input, max);
  if (Array.isArray(input)) return input.map((item) => cutInput(item, max));
  if (typeof input !== 'object' || input === null) return input;
  return Object.fromEntries(
    Object.entries(input).map(([key, value]) => [key, cutInput(value, max)]),
  );
}

function isLong(block: Block, role: Message['role'], max: number): boolean {
  const limit = max + 100;
  if (block.type === 'tool_result') return block.content.length > limit;
  if (block.type === 'tool_use') {
    return (JSON.stringify(block.input)?.length ?? 0) > limit;
  }
  // The user's own words are never cut here.
  return role === 'assistant' && block.type === 'text' && block.text.length > limit;
}

function cutBlock(block: Block, max: number): Block {
  if (block.type === 'tool_result') {
    return { ...block, content: cutMiddle(block.content, max) };
  }
  if (block.type === 'tool_use') return { ...block, input: cutInput(block.input, max) };
  return block.type === 'text' ? { ...block, text: cutMiddle(block.text, max) } : block;
}

/**
 * Providers sign their thinking against the exact conversation before it. Once
 * history is edited those blocks would be rejected. Unsigned reasoning stays:
 * some providers require it back.
 */
export function dropSigned(messages: Message[]): Message[] {
  return messages
    .map((message) => ({
      ...message,
      content: message.content.filter(
        (block) => block.type !== 'reasoning' || block.providerData === undefined,
      ),
    }))
    .filter((message) => message.content.length > 0);
}

/** Cuts blocks longer than `max`, except in the last `spare` messages. */
export function shrink(messages: Message[], max: number, spare = 0): Message[] {
  const until = messages.length - spare;
  let editedEarlier = false;
  const result = messages.map((message, index) => {
    const long = (block: Block) => isLong(block, message.role, max);
    if (index >= until || !message.content.some(long)) return message;
    // Editing only the newest message leaves what was signed untouched.
    editedEarlier ||= index < messages.length - 1;
    const content = message.content.map((b) => (long(b) ? cutBlock(b, max) : b));
    return { ...message, content };
  });
  return editedEarlier ? dropSigned(result) : result;
}
