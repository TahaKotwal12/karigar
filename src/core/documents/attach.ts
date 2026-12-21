/** Files the user attached to a message, written out for the model. */
import { wrapToolResult } from '../safety/injection';

export interface AttachedFile {
  name: string;
  /** The words in it. */
  text: string;
}

const MAX_ONE = 60_000;

/** `maxChars` is shared by all of them, so the model keeps room to answer. */
export function attachedText(files: readonly AttachedFile[], maxChars: number): string {
  const each = Math.min(MAX_ONE, Math.floor(maxChars / Math.max(1, files.length)));
  return files
    .map(({ name, text }) => {
      const cut = text.length > each ? '\n[cut off: the file is longer than this]' : '';
      const content = text.slice(0, each) + cut;
      return `Attached file "${name}"\n${wrapToolResult('attachment', content)}`;
    })
    .join('\n\n');
}
