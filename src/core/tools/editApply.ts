/**
 * Search and replace for edit_file. A search must point at exactly one place:
 * first letter for letter, then ignoring differences in spacing. All edits
 * succeed or none do.
 */
import { dropCopiedMarks, unmark } from '../safety/injection';
import { closestLines } from './editHint';
import { loosePlaces, MAX_PLACES, type Place } from './looseMatch';
import { formatOf, restore, stripBom, toLf } from './textFormat';

export interface Edit {
  search: string;
  replace: string;
}

export type EditResult =
  /** `unmarked`: backslashes copied from tool output were left out. */
  | { ok: true; text: string; loose: boolean; unmarked: boolean }
  | { ok: false; message: string };

const lineAt = (text: string, index: number) => text.slice(0, index).split('\n').length;

/** True when the match begins part of the way through a line's indentation. */
function cutsIndent(text: string, search: string, at: number): boolean {
  if (!/^[ \t]/.test(search)) return false;
  let i = at - 1;
  while (text[i] === ' ' || text[i] === '\t') i--;
  return i < at - 1 && (i < 0 || text[i] === '\n');
}

function exactPlaces(text: string, { search, replace }: Edit): Place[] {
  const places: Place[] = [];
  // From the next letter, not the end: overlapping matches are ambiguous too.
  for (let at = text.indexOf(search); at >= 0; at = text.indexOf(search, at + 1)) {
    if (cutsIndent(text, search, at)) continue;
    places.push({ start: at, end: at + search.length, text: replace });
    if (places.length > MAX_PLACES) break;
  }
  return places;
}

type Located = { places: Place[]; loose: boolean } | { problem: string };

function locate(text: string, edit: Edit): Located {
  // The model may have copied the marks added to tool output.
  const plain = { ...edit, search: unmark(edit.search) };
  const tries = plain.search === edit.search ? [edit] : [edit, plain];
  for (const find of [exactPlaces, loosePlaces]) {
    for (const attempt of tries) {
      const places = find(text, attempt);
      if (typeof places === 'string') return { problem: places };
      if (places.length) return { places, loose: find === loosePlaces };
    }
  }
  return { places: [], loose: false };
}

/** Positions in the LF-only text, turned into positions in the real one. */
function originalIndex(original: string): (index: number) => number {
  const returns: number[] = [];
  for (const match of original.matchAll(/\r\n/g)) {
    returns.push(match.index - returns.length);
  }
  return (index) => {
    let low = 0;
    let high = returns.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((returns[middle] ?? 0) < index) low = middle + 1;
      else high = middle;
    }
    return index + low;
  };
}

function problem(text: string, edit: Edit, places: Place[]): string {
  if (places.length > 1) {
    const lines = places.slice(0, 5).map((place) => lineAt(text, place.start));
    const count =
      places.length > MAX_PLACES ? `more than ${MAX_PLACES}` : `${places.length}`;
    return (
      `the search text matches ${count} places (lines ${lines.join(', ')}). ` +
      'Add more of the surrounding lines so it matches only one.'
    );
  }
  return `the search text was not found. ${closestLines(text, edit.search)}`;
}

export function applyEdits(original: string, edits: readonly Edit[]): EditResult {
  const format = formatOf(original);
  const eol = format.eol ?? '\n';
  const originalLf = toLf(stripBom(original));
  let body = stripBom(original);
  let loose = false;
  let unmarked = false;

  for (const [index, raw] of edits.entries()) {
    const refuse = (why: string): EditResult => ({
      ok: false,
      message: `Edit ${index + 1} of ${edits.length}: ${why} Nothing was changed.`,
    });
    const asked = toLf(raw.replace);
    const edit = {
      search: toLf(stripBom(raw.search)),
      replace: dropCopiedMarks(asked, originalLf),
    };
    unmarked ||= edit.replace !== asked;
    if (!edit.search.trim()) {
      return refuse(
        'the search text is empty. Give the exact lines to replace, or use write_file.',
      );
    }
    if (!body) return refuse('the file is empty. Use write_file.');

    const text = toLf(body);
    const found = locate(text, edit);
    if ('problem' in found) return refuse(found.problem);
    const [place] = found.places;
    if (!place || found.places.length > 1) {
      return refuse(problem(text, edit, found.places));
    }
    loose ||= found.loose;
    const at = originalIndex(body);
    const replacement = place.text.replace(/\n/g, eol);
    body = body.slice(0, at(place.start)) + replacement + body.slice(at(place.end));
  }

  const result = restore(body, format);
  if (result === original) {
    return { ok: false, message: 'These edits would change nothing.' };
  }
  return { ok: true, text: result, loose, unmarked };
}
