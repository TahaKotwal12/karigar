/** Finds the "@word" being typed, and puts a chosen file name in its place. */

export interface Mention {
  /** Where the "@" is. */
  start: number;
  /** What was typed after it. */
  query: string;
}

/** The "@..." right before the caret, if the caret is at the end of one. */
export function findMention(text: string, caret: number): Mention | undefined {
  const before = text.slice(0, caret);
  const found = /(?:^|\s)@([^\s@]*)$/.exec(before);
  if (!found) return undefined;
  const query = found[1] ?? '';
  return { start: caret - query.length - 1, query };
}

/** Names with spaces are quoted, the way the agent reads them. */
export function mentionText(path: string): string {
  return /\s/.test(path) ? `@"${path}"` : `@${path}`;
}

export function insertMention(
  text: string,
  caret: number,
  mention: Mention,
  path: string,
): { text: string; caret: number } {
  const inserted = `${mentionText(path)} `;
  const next = text.slice(0, mention.start) + inserted + text.slice(caret);
  return { text: next, caret: mention.start + inserted.length };
}

/** "/" at the very start of the box, with no space typed yet. */
export function findSlash(text: string, caret: number): string | undefined {
  const found = /^\/(\S*)$/.exec(text.slice(0, caret));
  return found ? (found[1] ?? '') : undefined;
}
