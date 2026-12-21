/**
 * "@src/a.ts" in a message attaches that file. It goes through the same read and
 * list tools as the model, so the same rules apply.
 */
import { KarigarError, AbortedError, PolicyDeniedError } from '../errors';
import { wrapToolResult } from '../safety/injection';
import { openPath } from '../tools/access';
import { listFilesTool } from '../tools/listFiles';
import { readFileTool } from '../tools/readFile';
import type { ToolContext, ToolOutcome } from '../tools/types';

const MAX_MENTIONS = 10;
const MAX_ONE = 20_000;
const MAX_ALL = 60_000;

/** Not preceded by a letter, so e-mail addresses are left alone. */
const MENTION = /(?<![\w@.`/\\-])@(?:"([^"\n]{1,260})"|([^\s"'`<>,;:(){}@]{1,260}))/g;

/** Code and error lists quoted from files: names in them were not typed by the person. */
const QUOTED = /^(`{3,})[^\n]*\n[\s\S]*?^\1`*[ \t]*$/gm;

/** Drops sentence punctuation, and a "]" that closes brackets outside the path. */
function trimmed(path: string): string {
  let out = path.replace(/[.!?]+$/, '');
  while (out.endsWith(']') && out.split('[').length < out.split(']').length) {
    out = out.slice(0, -1);
  }
  return out;
}

export function parseMentions(text: string): string[] {
  const found = new Set<string>();
  for (const [, quoted, bare] of text.replace(QUOTED, '').matchAll(MENTION)) {
    const path = quoted ?? (bare && trimmed(bare));
    if (path) found.add(path);
    if (found.size === MAX_MENTIONS) break;
  }
  return [...found];
}

/** A bare word like "@alice" is probably not meant as a file. */
const looksLikePath = (mention: string) => /[./\\]/.test(mention);

async function attach(
  context: ToolContext,
  path: string,
): Promise<ToolOutcome | undefined> {
  try {
    const target = await openPath(context, path);
    if (typeof target === 'string') {
      const quiet = !looksLikePath(path) && target.includes('does not exist');
      return quiet ? undefined : { ok: false, content: target };
    }
    const tool = target.info.type === 'directory' ? listFilesTool : readFileTool;
    return await tool.run({ path }, context);
  } catch (error) {
    if (error instanceof AbortedError || !(error instanceof KarigarError)) throw error;
    const why = error instanceof PolicyDeniedError ? error.reason : error.userMessage;
    return { ok: false, content: why };
  }
}

export interface Expanded {
  /** To add to the user's message; empty when nothing was attached. */
  text: string;
  /** For the user: what could not be attached. */
  notes: string[];
}

export async function expandMentions(
  context: ToolContext,
  message: string,
  /** The editor's error list; not connected yet. */
  problems?: () => Promise<string>,
  maxChars = MAX_ALL,
): Promise<Expanded> {
  const parts: string[] = [];
  const notes: string[] = [];
  let room = Math.min(maxChars, MAX_ALL);

  for (const mention of parseMentions(message)) {
    let outcome: ToolOutcome | undefined;
    if (mention !== 'problems') outcome = await attach(context, mention);
    else if (problems) outcome = { ok: true, content: await problems() };
    else outcome = { ok: false, content: 'The problem list is not available yet.' };

    if (!outcome) continue;
    if (!outcome.ok) notes.push(`@${mention}: ${outcome.content}`);
    else if (room <= 0) notes.push(`@${mention} was left out: too much is attached.`);
    else {
      const limit = Math.min(MAX_ONE, room);
      const cut =
        outcome.content.length > limit ? '\n[cut off: read the file for more]' : '';
      const content = outcome.content.slice(0, limit) + cut;
      room -= content.length;
      parts.push(`@${mention}\n${wrapToolResult('mention', content)}`);
    }
  }
  return { text: parts.join('\n\n'), notes };
}
