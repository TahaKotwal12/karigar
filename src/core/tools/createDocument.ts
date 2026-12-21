/**
 * Makes a Word, Excel or PDF file from words. The card shows the words, because a
 * person cannot judge the bytes; the same guards as write_file apply.
 */
import * as z from 'zod';
import { documentKind, documentText } from '../documents/read';
import { makeSheet } from '../documents/writeSheet';
import { makeWord } from '../documents/writeWord';
import { AbortedError, DocumentError } from '../errors';
import { newId } from '../ids';
import { confine } from '../safety/confinement';
import { loadIgnore } from '../safety/ignore';
import { guardWrite, isSensitiveWrite } from '../safety/writeGuard';
import { isUnsavable, BROKEN_TEXT, refusal, type Refusal } from './commitWrite';
import { diffFiles } from './diff';
import { defineTool, fail, ok, type ToolContext } from './types';

const MAX_FILE = 10 * 1024 * 1024;
export const REPLACING =
  '[This replaces the file. Its old formatting and pictures will be lost.]';

interface Target {
  absolute: string;
  relative: string;
  /** Changes what runs later, so it is never approved by itself. */
  sensitive: boolean;
  /** The old file's bytes, or null when there is none. */
  old: Uint8Array | null;
}

async function open(context: ToolContext, path: string): Promise<Target | Refusal> {
  const { fs, root, platform } = context;
  const confined = await confine(fs, root, path, { platform });
  const guard = guardWrite(context.role ?? '', confined, context.testGlobs);
  if (!guard.allow) {
    const role = context.role || 'unknown';
    return {
      refused: `Not allowed to write "${path}": ${guard.reason}`,
      warning: `Blocked: the ${role} role tried to write "${path}". ${guard.reason}`,
    };
  }
  const ignore = await loadIgnore(fs, root);
  if ([confined.requested, confined.relative].some((name) => ignore.isIgnored(name))) {
    return {
      refused: `"${path}" is excluded by the project's ignore rules. Do not write it.`,
    };
  }
  const info = await fs.stat(confined.absolute);
  if (info && info.type !== 'file') {
    return { refused: `"${path}" is a folder, not a file.` };
  }
  if (info && info.size > MAX_FILE) {
    return { refused: `"${path}" is too large to replace (over 10 MB).` };
  }
  const old = info ? await fs.readFile(confined.absolute) : null;
  const { absolute, relative, requested } = confined;
  const sensitive = [requested, relative].some(isSensitiveWrite);
  return { absolute, relative, sensitive, old };
}

async function oldWords(context: ToolContext, target: Target): Promise<string | null> {
  if (!target.old) return null;
  const words = await documentText(target.relative, target.old, context.pdf).catch(
    (error: unknown) => {
      if (error instanceof DocumentError) return '';
      throw error;
    },
  );
  return `${REPLACING}\n${words}`;
}

async function build(context: ToolContext, path: string, content: string) {
  const kind = documentKind(path);
  if (kind === 'docx') return { data: makeWord(content), replaced: 0 };
  if (kind === 'xlsx') return { data: makeSheet(content), replaced: 0 };
  if (!context.pdf) throw new DocumentError('nopdf');
  return context.pdf.make(content);
}

const same = (a: Uint8Array | null, b: Uint8Array | null) =>
  a === null || b === null ? a === b : Buffer.from(a).equals(Buffer.from(b));

async function save(context: ToolContext, absolute: string, data: Uint8Array) {
  const temp = `${absolute.replace(/[^\\/]*$/, '')}.karigar-tmp-${newId()}`;
  try {
    await context.fs.writeFile(temp, data);
    await context.fs.rename(temp, absolute);
  } catch (error) {
    await context.fs.delete(temp).catch(() => {});
    throw error;
  }
}

export const createDocumentTool = defineTool({
  name: 'create_document',
  description:
    'Create or replace a Word (.docx), Excel (.xlsx) or PDF (.pdf) file in the workspace. ' +
    'For .docx and .pdf send simple Markdown: # headings, - lists, 1. lists, **bold**, | tables | and ``` code. ' +
    'For .xlsx send rows with commas (CSV), quoting values that contain commas; a line "## Sheet: Name" ' +
    'starts a new sheet and values starting with = are formulas. Replacing a document loses its old formatting.',
  risk: 'write',
  inputSchema: z.strictObject({
    path: z.string().min(1).describe('A .docx, .xlsx or .pdf path in the workspace'),
    content: z.string().max(500_000).describe('The whole content of the document'),
  }),
  async run({ path, content }, context) {
    const kind = documentKind(path);
    if (kind !== 'docx' && kind !== 'xlsx' && kind !== 'pdf') {
      return fail(
        'Only .docx, .xlsx and .pdf can be made here. Use write_file for text.',
      );
    }
    if (isUnsavable(content)) return fail(BROKEN_TEXT);
    const target = await open(context, path);
    if ('refused' in target) return refusal(target);
    const before = await oldWords(context, target);
    const decision = await context.approval.request(
      {
        kind: 'write',
        path: target.relative,
        before,
        after: content,
        diff: diffFiles(target.relative, before, content).diff,
        sensitive: target.sensitive,
        toolUseId: context.toolUseId,
      },
      context.signal,
    );
    if (!decision.approved) {
      const why = decision.reason ? ` They said: ${decision.reason}` : '';
      return fail(
        `The user did not approve this document.${why} Do not repeat it unchanged.`,
      );
    }
    let made;
    try {
      made = await build(context, path, decision.editedContent ?? content);
    } catch (error) {
      if (error instanceof DocumentError) return fail(error.userMessage);
      throw error;
    }
    await context.beforeChange?.();
    // Deciding takes time: the file or a link may be different now.
    const now = await open(context, path);
    if (
      'refused' in now ||
      now.absolute !== target.absolute ||
      !same(now.old, target.old)
    ) {
      return fail(`"${path}" changed while waiting for approval. Ask again.`);
    }
    if (context.signal?.aborted) throw new AbortedError();
    await context.checkpoints?.keep?.(target.absolute);
    await save(context, target.absolute, made.data);
    if (context.session && target.sensitive) context.session.sensitiveWritten = true;
    const lost = made.replaced
      ? ` ${made.replaced} letters the PDF font cannot draw became "?": tell the user, and offer a Word file, which keeps them.`
      : '';
    return ok(`Saved "${target.relative}".${lost}`);
  },
});
