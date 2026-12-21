/**
 * An Excel file made from rows with commas. A line "## Sheet: Name" starts a new
 * sheet. Formulas are kept, except those that could reach outside the file.
 */
import { isFormula } from './formula';
import { escape } from './xml';
import { writeZip } from './zip';

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

interface Sheet {
  name: string;
  rows: string[][];
}

/** Rows with commas, where a quoted value may hold commas and line breaks. */
function parseRows(text: string): string[][] {
  const rows: string[][] = [[]];
  let value = '';
  let quoted = false;
  /** A quoted value is kept exactly; others lose the spaces around them. */
  let exact = false;
  const end = () => {
    rows.at(-1)?.push(exact ? value : value.trim());
    value = '';
    exact = false;
  };
  for (let i = 0; i < text.length; i++) {
    const letter = text[i];
    if (quoted) {
      if (letter !== '"') value += letter;
      else if (text[i + 1] === '"') value += text[++i];
      else quoted = false;
    } else if (letter === '"' && !exact && !value.trim()) {
      value = '';
      quoted = exact = true;
    } else if (letter === ',') end();
    else if (letter === '\n') {
      end();
      rows.push([]);
    } else if (letter !== '\r' && !(exact && letter === ' ')) value += letter;
  }
  end();
  return rows;
}

/** Excel allows 31 letters, no []:*?/\ and no two sheets with one name. */
function sheetName(wanted: string, taken: Set<string>): string {
  const clean =
    wanted
      .replace(/[[\]:*?/\\]+/g, ' ')
      .trim()
      .slice(0, 28)
      .replace(/^'+|'+$/g, '')
      .trim() || 'Sheet';
  let name = clean;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${clean} ${n}`;
  taken.add(name.toLowerCase());
  return name;
}

function sheets(source: string): Sheet[] {
  const pieces = source.trim().split(/^## Sheet:[ \t]*(.*)$/m);
  const taken = new Set<string>();
  const found: Sheet[] = [];
  const add = (name: string, body: string) =>
    found.push({
      name: sheetName(name, taken),
      rows: parseRows(body.replace(/^\n+|\n+$/g, '')),
    });
  if (pieces[0]?.trim() || pieces.length === 1) add('Sheet1', pieces[0] ?? '');
  for (let i = 1; i < pieces.length; i += 2) {
    add(pieces[i] ?? '', (pieces[i + 1] ?? '').replace(/^\r/, ''));
  }
  return found;
}

/** What Excel itself can hold. */
const MAX_ROWS = 100_000;
const MAX_COLUMNS = 16_384;
const MAX_CELL = 32_767;

const letters = (column: number): string =>
  (column >= 26 ? letters(Math.floor(column / 26) - 1) : '') +
  String.fromCharCode(65 + (column % 26));

function cell(value: string, row: number, column: number): string {
  if (!value) return '';
  const at = `r="${letters(column)}${row + 1}"${row === 0 ? ' s="1"' : ''}`;
  const formula = value.startsWith('=') ? value.slice(1) : '';
  if (formula && formula.length < 8000 && isFormula(formula)) {
    return `<c ${at}><f>${escape(formula)}</f></c>`;
  }
  // A leading zero (a phone number, a code) must stay as typed.
  if (/^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(value)) return `<c ${at}><v>${value}</v></c>`;
  return `<c ${at} t="inlineStr"><is><t xml:space="preserve">${escape(value.slice(0, MAX_CELL))}</t></is></c>`;
}

function sheetXml(sheet: Sheet): string {
  const rows = sheet.rows.slice(0, MAX_ROWS).map((row) => row.slice(0, MAX_COLUMNS));
  const width = rows.reduce((most, row) => Math.max(most, row.length), 1);
  const widths = Array.from({ length: Math.min(width, 200) }, (_, c) => {
    const longest = rows.reduce((most, row) => Math.max(most, row[c]?.length ?? 0), 8);
    return `<col min="${c + 1}" max="${c + 1}" width="${Math.min(60, longest + 2)}" customWidth="1"/>`;
  });
  const data = rows
    .map(
      (row, r) =>
        `<row r="${r + 1}">${row.map((value, c) => cell(value, r, c)).join('')}</row>`,
    )
    .join('');
  return `${XML}<worksheet xmlns="${MAIN}"><cols>${widths.join('')}</cols><sheetData>${data}</sheetData></worksheet>`;
}

const STYLES =
  `${XML}<styleSheet xmlns="${MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>` +
  '<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>' +
  '<cellXfs count="2"><xf numFmtId="0" fontId="0"/><xf numFmtId="0" fontId="1" applyFont="1"/></cellXfs>' +
  '</styleSheet>';

const relationship = (id: number, type: string, target: string) =>
  `<Relationship Id="rId${id}" Type="${REL}/${type}" Target="${target}"/>`;

const relationships = (inner: string) =>
  `${XML}<Relationships xmlns="${PACKAGE}/relationships">${inner}</Relationships>`;

const override = (part: string, kind: string) =>
  `<Override PartName="/xl/${part}.xml" ContentType="${TYPE}.${kind}+xml"/>`;

export function makeSheet(source: string): Uint8Array {
  const all = sheets(source);
  const types =
    `${XML}<Types xmlns="${PACKAGE}/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    override('workbook', 'sheet.main') +
    override('styles', 'styles') +
    all.map((_, i) => override(`worksheets/sheet${i + 1}`, 'worksheet')).join('') +
    '</Types>';
  const list = all
    .map(
      (s, i) => `<sheet name="${escape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
    )
    .join('');
  const parts: Record<string, string> = {
    '[Content_Types].xml': types,
    '_rels/.rels': relationships(relationship(1, 'officeDocument', 'xl/workbook.xml')),
    'xl/workbook.xml': `${XML}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${list}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': relationships(
      all
        .map((_, i) => relationship(i + 1, 'worksheet', `worksheets/sheet${i + 1}.xml`))
        .join('') + relationship(all.length + 1, 'styles', 'styles.xml'),
    ),
    'xl/styles.xml': STYLES,
  };
  all.forEach((sheet, i) => {
    parts[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(sheet);
  });
  return writeZip(
    Object.entries(parts).map(([name, text]) => ({
      name,
      data: new TextEncoder().encode(text),
    })),
  );
}
