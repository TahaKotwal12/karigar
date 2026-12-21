/**
 * For an approval card: which named things a change touches, and who else uses
 * them. It asks the editor's code engine and never blocks an approval for long.
 */
import type { CodeSymbol, Place } from '../ports';
import type { WriteImpact } from '../types';
import { withoutLocals } from './codeTools';
import { changedLines, type Edits } from './diff';
import { readable } from './readable';
import type { ToolContext } from './types';

const MAX_THINGS = 5;
const MAX_PLACES = 5;
/** A thing used everywhere (a logger) must not keep the card waiting. */
const MAX_CHECKED = 200;
/** The person waits for this before the card shows; a busy engine must not hold it up. */
const WAIT_MS = 5000;
/** After a silence, the engine is not asked again for this long. */
const SLOW_FOR_MS = 3 * 60_000;

const NOT_ANSWERED =
  'VS Code did not answer in time (it may still be reading the project), so the uses may be incomplete. Use search_files to check.';
const TOO_SLOW = 'Not checked: VS Code was too slow to answer a moment ago.';
const UNSAVED =
  'This file has changes that are not saved in the editor, so Karigar cannot tell which functions this change touches.';

const slowSince = new Map<string, number>();
export const forgetSlowEngine = () => slowSince.clear();

const last = (s: CodeSymbol) => s.endLine ?? s.line;

/** Named things whose lines hold a change, without the ones that only wrap another. */
function touched(symbols: CodeSymbol[], edits: Edits): CodeSymbol[] {
  const holds = (s: CodeSymbol) =>
    edits.changed.some((line) => line >= s.line && line <= last(s)) ||
    // Code added after the closing line belongs to no one.
    edits.inserted.some((above) => above >= s.line && above + 1 <= last(s));
  const hit = withoutLocals(symbols).filter((s) => s.kind !== 'callback' && holds(s));
  return hit
    .filter(
      (s) =>
        !hit.some(
          (t) => t !== s && t.depth > s.depth && t.line >= s.line && last(t) <= last(s),
        ),
    )
    .slice(0, MAX_THINGS);
}

async function usesOf(context: ToolContext, s: CodeSymbol, signal: AbortSignal) {
  const found: Place[] | undefined = await context.code?.references(s, signal);
  if (!found || signal.aborted) return undefined;
  const seen = new Set<string>();
  const others = found.filter((p) => {
    const own = p.path === s.path && p.line >= s.line && p.line <= last(s);
    const key = `${p.path}:${p.line}`;
    if (own || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const places = await readable(context, others.slice(0, MAX_CHECKED));
  return { places, more: Math.max(0, others.length - MAX_CHECKED) };
}

export async function writeImpact(
  context: ToolContext,
  target: { absolute: string; relative: string; before: string },
  after: string,
  signal?: AbortSignal,
): Promise<WriteImpact | undefined> {
  const { code } = context;
  if (!code) return undefined;
  const edits = changedLines(target.before, after);
  if (!edits || (!edits.changed.length && !edits.inserted.length)) return undefined;
  // The engine reads the editor's text, the change was worked out against the file.
  if (code.unsaved?.(target.absolute)) return { items: [], note: UNSAVED };
  if (Date.now() - (slowSince.get(context.root) ?? -Infinity) < SLOW_FOR_MS) {
    return { items: [], note: TOO_SLOW };
  }
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), WAIT_MS);
  const forward = () => stop.abort();
  signal?.addEventListener('abort', forward, { once: true });
  const silent = (): WriteImpact | undefined => {
    if (signal?.aborted) return undefined; // Stop was pressed: not the engine's fault
    slowSince.set(context.root, Date.now());
    return { items: [], note: NOT_ANSWERED };
  };
  try {
    const symbols = await code.fileSymbols(target.absolute, stop.signal);
    if (!symbols) return silent();
    const things = touched(symbols, edits);
    if (!things.length) return undefined;
    const found = await Promise.all(
      things.map(async (s) => {
        const uses = await usesOf(context, s, stop.signal);
        const places = uses?.places ?? [];
        const files = new Set(places.map((p) => p.relative));
        return {
          answered: uses !== undefined,
          item: {
            name: s.name,
            kind: s.kind,
            at: `${target.relative}:${s.line}`,
            answered: uses !== undefined,
            total: places.length + (uses?.more ?? 0),
            files: files.size,
            ...(uses && uses.more > 0 && { partial: true as const }),
            places: places.slice(0, MAX_PLACES).map((p) => `${p.relative}:${p.line}`),
          },
        };
      }),
    );
    const quiet = found.some((one) => !one.answered);
    const note = quiet ? silent()?.note : undefined;
    return { items: found.map((one) => one.item), ...(note && { note }) };
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forward);
  }
}
