/**
 * The only way a tool changes a file: confine, write guard, ignore rules, the
 * user's approval, a second look, then a safe swap into place.
 */
import { AbortedError } from '../errors';
import { newId } from '../ids';
import type { ApprovalDecision } from '../ports';
import { confine, type Confined } from '../safety/confinement';
import { loadIgnore } from '../safety/ignore';
import { guardWrite, isSensitiveWrite } from '../safety/writeGuard';
import { isBinary } from './access';
import { diffFiles } from './diff';
import { writeImpact } from './impact';
import { fail, ok, type ToolContext, type ToolOutcome } from './types';

const MAX_FILE = 10 * 1024 * 1024;

/** Half of a two-part character would be saved as something else. */
export const isBrokenText = (text: string) => /\p{Surrogate}/u.test(text);
export const BROKEN_TEXT =
  'The text has a zero byte or a broken character. Send complete, plain text.';
export const MARKS_REMOVED =
  ' Backslashes that Karigar adds to tool output were left out of the file.';
export const isUnsavable = (text: string) => text.includes('\0') || isBrokenText(text);

export interface Writable extends Confined {
  /** The current text, or null when there is no file yet. */
  before: string | null;
}

async function currentText(
  context: ToolContext,
  path: string,
  absolute: string,
): Promise<{ before: string | null } | string> {
  const info = await context.fs.stat(absolute);
  if (!info) return { before: null };
  if (info.type !== 'file') return `"${path}" is a folder, not a file.`;
  if (info.size > MAX_FILE) return `"${path}" is too large to change (over 10 MB).`;
  const data = await context.fs.readFile(absolute);
  if (isBinary(data)) return `"${path}" is a binary file and cannot be changed.`;
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    return { before: decoder.decode(data) };
  } catch {
    return `"${path}" is not UTF-8 text, so saving it would damage it. Leave it alone.`;
  }
}

/** Why a file may not be written. A guard refusal also warns the user. */
export interface Refusal {
  refused: string;
  warning?: string;
}

export const isRefusal = (value: Writable | Refusal): value is Refusal =>
  'refused' in value;

/** The outcome for a refused write. */
export const refusal = ({ refused, warning }: Refusal): ToolOutcome => ({
  ...fail(refused),
  ...(warning && { warning }),
});

/** The file to change, or the reason (for the model) it may not be. */
export async function openForWrite(
  context: ToolContext,
  path: string,
): Promise<Writable | Refusal> {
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
  const current = await currentText(context, path, confined.absolute);
  return typeof current === 'string' ? { refused: current } : { ...confined, ...current };
}

/** Readers see the old file or the new one, never half of it. */
async function writeAtomically(
  context: ToolContext,
  absolute: string,
  text: string,
): Promise<void> {
  const temp = `${absolute.replace(/[^\\/]*$/, '')}.karigar-tmp-${newId()}`;
  try {
    await context.fs.writeFile(temp, new TextEncoder().encode(text));
    await context.fs.rename(temp, absolute);
  } catch (error) {
    // Best effort: the first error is the one worth reporting.
    await context.fs.delete(temp).catch(() => {});
    throw error;
  }
}

function askUser(
  context: ToolContext,
  target: Writable,
  after: string,
): Promise<ApprovalDecision> {
  const { relative, requested, before, absolute } = target;
  return context.approval.request(
    {
      kind: 'write',
      path: relative,
      before,
      after,
      diff: diffFiles(relative, before, after).diff,
      sensitive: [requested, relative].some(isSensitiveWrite),
      toolUseId: context.toolUseId,
      ...(context.code &&
        before !== null && {
          impact: (signal?: AbortSignal) =>
            writeImpact(context, { absolute, relative, before }, after, signal),
        }),
    },
    context.signal,
  );
}

export async function commitWrite(
  context: ToolContext,
  path: string,
  target: Writable,
  after: string,
): Promise<ToolOutcome> {
  if (after === target.before) return ok(`"${path}" already has exactly that content.`);
  const decision = await askUser(context, target, after);
  if (!decision.approved) {
    const why = decision.reason ? ` They said: ${decision.reason}` : '';
    return fail(
      `The user did not approve this change.${why} Do not repeat it unchanged.`,
    );
  }
  await context.beforeChange?.();
  // Deciding takes time: the file or a link may be different now.
  const now = await openForWrite(context, path);
  // A refusal here (the guard or a new link) is reported as a change; the first check already warned.
  if (
    isRefusal(now) ||
    now.absolute !== target.absolute ||
    now.before !== target.before
  ) {
    return fail(
      `"${path}" changed while waiting for approval. Read it again, then redo the change.`,
    );
  }
  await context.checkpoints?.keep?.(target.absolute);
  if (context.signal?.aborted) throw new AbortedError();

  const final = decision.editedContent ?? after;
  await writeAtomically(context, target.absolute, final);
  const names = [target.requested, target.relative];
  if (context.session && names.some(isSensitiveWrite)) {
    context.session.sensitiveWritten = true;
  }
  const { added, removed } = diffFiles(target.relative, target.before, final);
  const edited =
    final === after ? '' : ' The user changed your text before saving: read the file.';
  return ok(`Saved "${target.relative}" (+${added} -${removed}).${edited}`);
}
