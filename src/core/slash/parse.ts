/**
 * Tells "/ask why is this slow" (a command) from "/etc/hosts" (a path). A command
 * is a slash, a name, then the end or a space: nothing glued to the name.
 */
export interface ParsedSlash {
  name: string;
  args: string;
}

const COMMAND = /^\/([A-Za-z][A-Za-z0-9-]{0,29})(?:\s+([\s\S]*))?$/;

export function parseSlash(text: string): ParsedSlash | undefined {
  const found = COMMAND.exec(text.trim());
  if (!found) return undefined;
  return { name: (found[1] ?? '').toLowerCase(), args: (found[2] ?? '').trim() };
}
