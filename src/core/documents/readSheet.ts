/** Excel (.xlsx) as rows with commas, one block per sheet. */
import { DocumentError } from '../errors';
import { attribute, tags } from './xml';
import type { Zip } from './zip';

const MAX_COLUMNS = 200;
const MAX_ROWS = 10_000;
/** One long shared text used in many cells could otherwise fill the memory. */
const MAX_CHARS = 2_000_000;

function sharedStrings(xml: string): string[] {
  const out: string[] = [];
  let text = '';
  let phonetic = false;
  for (const tag of tags(xml)) {
    if (tag.name === 'rPh') phonetic = !tag.closing;
    else if (tag.name === 't' && !tag.closing && !tag.empty && !phonetic) {
      text += tag.after;
    } else if (tag.name === 'si' && (tag.closing || tag.empty)) {
      out.push(text);
      text = '';
    }
  }
  return out;
}

/** Excel stores a date as a day number; only the cell's style says it is one. */
function dateStyles(xml: string): Set<number> {
  const custom = new Set<string>();
  const styles = new Set<number>();
  let inCells = false;
  let index = 0;
  for (const tag of tags(xml)) {
    if (tag.name === 'numFmt') {
      const code = (attribute(tag, 'formatCode') ?? '').replace(
        /"[^"]*"|\[[^\]]*\]/g,
        '',
      );
      if (/[dy]/i.test(code)) custom.add(attribute(tag, 'numFmtId') ?? '');
    } else if (tag.name === 'cellXfs') inCells = !tag.closing;
    else if (inCells && tag.name === 'xf' && !tag.closing) {
      const id = attribute(tag, 'numFmtId') ?? '';
      const n = Number(id);
      if ((n >= 14 && n <= 17) || n === 22 || custom.has(id)) styles.add(index);
      index++;
    }
  }
  return styles;
}

const asDate = (serial: number) =>
  new Date(Math.round((serial - 25_569) * 86_400_000))
    .toISOString()
    .replace('T00:00:00.000Z', '')
    .replace(/:\d\d\.\d{3}Z$/, '')
    .replace('T', ' ');

const column = (reference: string) =>
  [...(/^[A-Z]+/.exec(reference)?.[0] ?? '')].reduce(
    (n, letter) => n * 26 + letter.charCodeAt(0) - 64,
    0,
  ) - 1;

const csv = (value: string) =>
  /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

interface Cell {
  at: number;
  type: string;
  style: number;
  value: string;
  formula: string;
}

function shown(cell: Cell, shared: string[], dates: Set<number>): string {
  const { type, value, formula, style } = cell;
  if (!value) return formula ? `=${formula}` : '';
  if (type === 's') return shared[Number(value)] ?? '';
  if (type === 'b') return value === '1' ? 'TRUE' : 'FALSE';
  const number = Number(value);
  const isDate = !type && dates.has(style) && number > 0 && number < 2_958_466;
  return isDate ? asDate(number) : value;
}

function sheetRows(
  xml: string,
  shared: string[],
  dates: Set<number>,
  room: { left: number },
): string[] {
  const rows: string[] = [];
  let row: string[] = [];
  let cell: Cell | undefined;
  for (const tag of tags(xml)) {
    const { name, closing } = tag;
    if (name === 'c' && !closing) {
      const at = column(attribute(tag, 'r') ?? '');
      cell = {
        at: at < 0 ? row.length : at,
        type: attribute(tag, 't') ?? '',
        style: Number(attribute(tag, 's') ?? 0),
        value: '',
        formula: '',
      };
      if (tag.empty) cell = undefined;
    } else if (cell && !closing && (name === 'v' || name === 't'))
      cell.value += tag.after;
    else if (cell && !closing && name === 'f') cell.formula += tag.after;
    else if (cell && closing && name === 'c') {
      if (cell.at < MAX_COLUMNS && room.left > 0) {
        const value = csv(shown(cell, shared, dates).slice(0, room.left));
        room.left -= value.length;
        row[cell.at] = value;
      }
      cell = undefined;
    } else if (closing && name === 'row') {
      rows.push(Array.from(row, (value) => value ?? '').join(','));
      row = [];
      if (rows.length >= MAX_ROWS || room.left <= 0) {
        rows.push('[cut off: the sheet has more rows]');
        break;
      }
    }
  }
  return rows;
}

function targets(xml: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const tag of tags(xml)) {
    if (tag.name !== 'Relationship') continue;
    const target = (attribute(tag, 'Target') ?? '').replace(/^\/?(xl\/)?/, '');
    found.set(attribute(tag, 'Id') ?? '', `xl/${target}`);
  }
  return found;
}

export function sheetText(zip: Zip): string {
  const book = zip.text('xl/workbook.xml');
  if (book === undefined) throw new DocumentError('damaged');
  const parts = targets(zip.text('xl/_rels/workbook.xml.rels') ?? '');
  const shared = sharedStrings(zip.text('xl/sharedStrings.xml') ?? '');
  const dates = dateStyles(zip.text('xl/styles.xml') ?? '');
  const sheets: string[] = [];
  const room = { left: MAX_CHARS };
  for (const tag of tags(book)) {
    if (room.left <= 0) break;
    if (tag.name !== 'sheet' || tag.closing) continue;
    const xml = zip.text(parts.get(attribute(tag, 'r:id') ?? '') ?? '');
    if (xml === undefined) continue;
    const rows = sheetRows(xml, shared, dates, room);
    sheets.push(
      [`## Sheet: ${attribute(tag, 'name') ?? ''}`, ...rows].join('\n').trimEnd(),
    );
  }
  return sheets.join('\n\n');
}
