/**
 * The fallback search: whole lines that are equal apart from spacing. The new
 * text is moved to the file's indentation, and refused when that cannot be done
 * without guessing, because indentation can change what code means.
 */
import type { Edit } from './editApply';

/** Longer searches must match exactly; this bounds the work. */
const MAX_SEARCH_LINES = 500;
export const MAX_PLACES = 20;

export interface Place {
  start: number;
  end: number;
  text: string;
}

export const BAD_INDENT =
  'the lines were found, but their indentation differs too much to carry over safely. ' +
  'Copy them from the file with the same leading spaces or tabs.';

const squash = (line: string) => line.trim().replace(/\s+/g, ' ');
const indentOf = (line: string) => /^[ \t]*/.exec(line)?.[0] ?? '';

/** Search indentation to file indentation; undefined if the nesting differs. */
function indentMap(search: string[], file: string[]) {
  const map = new Map<string, string>();
  for (const [i, line] of search.entries()) {
    if (!line.trim()) continue;
    const from = indentOf(line);
    const to = indentOf(file[i] ?? '');
    if ((map.get(from) ?? to) !== to) return undefined;
    map.set(from, to);
  }
  const widths = [...map].sort(([a], [b]) => a.length - b.length);
  const deeper = widths.every(
    ([, to], i) => i === 0 || to.length > (widths[i - 1]?.[1].length ?? 0),
  );
  return deeper ? map : undefined;
}

function reindent(replace: string, map: Map<string, string>): string | undefined {
  if ([...map].every(([from, to]) => from === to)) return replace;
  const known = [...map.keys()].sort((a, b) => b.length - a.length);
  const out: string[] = [];
  for (const line of replace.split('\n')) {
    if (!line.trim()) {
      out.push(line);
      continue;
    }
    const indent = indentOf(line);
    const from = known.find((candidate) => indent.startsWith(candidate));
    if (from === undefined) return undefined;
    const to = (map.get(from) ?? '') + indent.slice(from.length);
    if (to.includes(' ') && to.includes('\t')) return undefined;
    out.push(to + line.slice(indent.length));
  }
  return out.join('\n');
}

/** Where a match is, in lines; only a unique one is turned into new text. */
function matchingLines(lines: string[], keys: string[]): number[] {
  const squashed = lines.map(squash);
  const found: number[] = [];
  for (let i = 0; i + keys.length <= lines.length; i++) {
    if (keys.every((key, k) => squashed[i + k] === key)) found.push(i);
    if (found.length > MAX_PLACES) break;
  }
  return found;
}

export function loosePlaces(text: string, edit: Edit): Place[] | typeof BAD_INDENT {
  const wanted = edit.search.replace(/\n$/, '').split('\n');
  const keys = wanted.map(squash);
  if (wanted.length > MAX_SEARCH_LINES || !keys.some(Boolean)) return [];
  const lines = text.split('\n');
  const found = matchingLines(lines, keys);
  const places = found.map((i) => {
    const start = lines.slice(0, i).reduce((sum, line) => sum + line.length + 1, 0);
    const length = lines.slice(i, i + keys.length).join('\n').length;
    return { start, end: start + length, text: '' };
  });
  const [place] = places;
  const [first] = found;
  if (!place || first === undefined || places.length > 1) return places;

  // Deleting removes the lines themselves, not just what is written on them.
  if (!edit.replace) {
    if (place.end < text.length) place.end++;
    else if (place.start > 0) place.start--;
    return places;
  }
  const map = indentMap(wanted, lines.slice(first, first + keys.length));
  const moved = map && reindent(edit.replace.replace(/\n$/, ''), map);
  if (moved === undefined) return BAD_INDENT;
  place.text = moved;
  return places;
}
