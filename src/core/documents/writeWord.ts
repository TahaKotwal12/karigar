/** A Word file made from simple Markdown. */
import { parseMarkdown, type Block, type Run } from './markdown';
import { escape } from './xml';
import { writeZip } from './zip';

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const run = ({ text, bold }: Run) =>
  `<w:r>${bold ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t xml:space="preserve">${escape(text)}</w:t></w:r>`;

const paragraph = (inner: string, properties = '') =>
  `<w:p>${properties && `<w:pPr>${properties}</w:pPr>`}${inner}</w:p>`;

const style = (id: string) => `<w:pStyle w:val="${id}"/>`;

function table(rows: string[][]): string {
  const width = rows.reduce((most, row) => Math.max(most, row.length), 1);
  const border = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((side) => `<w:${side} w:val="single" w:sz="4" w:color="999999"/>`)
    .join('');
  const each = Math.floor(9000 / width);
  const body = rows
    .map((row, r) => {
      const cells = Array.from({ length: width }, (_, c) => {
        const words = run({ text: row[c] ?? '', bold: r === 0 });
        return `<w:tc><w:tcPr><w:tcW w:w="${each}" w:type="dxa"/></w:tcPr>${paragraph(words)}</w:tc>`;
      });
      return `<w:tr>${cells.join('')}</w:tr>`;
    })
    .join('');
  const grid = `<w:gridCol w:w="${each}"/>`.repeat(width);
  const look = `<w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${border}</w:tblBorders></w:tblPr>`;
  // The empty paragraph keeps two tables from joining into one.
  return `<w:tbl>${look}<w:tblGrid>${grid}</w:tblGrid>${body}</w:tbl><w:p/>`;
}

/** `numbered` is the list a numbered line belongs to. */
function blockXml(block: Block, numbered: number): string {
  if (block.type === 'table') return table(block.rows);
  if (block.type === 'code') {
    return block.lines
      .map((text) => paragraph(run({ text, bold: false }), style('Code')))
      .join('');
  }
  const inner = block.runs.map(run).join('');
  if (block.type === 'heading') {
    return paragraph(inner, style(`Heading${Math.min(block.level, 3)}`));
  }
  if (block.type === 'paragraph') return paragraph(inner);
  const list = block.type === 'bullet' ? 1 : numbered;
  return paragraph(
    inner,
    `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${list}"/></w:numPr>`,
  );
}

const namedStyle = (id: string, name: string, size: number, extra = '', font = '') =>
  `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>` +
  `<w:pPr><w:spacing w:before="160" w:after="80"/></w:pPr>` +
  `<w:rPr>${font}${extra}<w:sz w:val="${size}"/></w:rPr></w:style>`;

const STYLES =
  `${XML}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr>` +
  '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Mangal"/><w:sz w:val="22"/>' +
  '</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120"/></w:pPr>' +
  '</w:pPrDefault></w:docDefaults>' +
  namedStyle('Heading1', 'heading 1', 36, '<w:b/><w:color w:val="1F3864"/>') +
  namedStyle('Heading2', 'heading 2', 28, '<w:b/><w:color w:val="1F3864"/>') +
  namedStyle('Heading3', 'heading 3', 24, '<w:b/>') +
  namedStyle(
    'Code',
    'Code',
    20,
    '',
    '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>',
  ) +
  '</w:styles>';

const list = (id: number, format: string, text: string) =>
  `<w:abstractNum w:abstractNumId="${id}"><w:lvl w:ilvl="0"><w:start w:val="1"/>` +
  `<w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/>` +
  '<w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>';

const num = (id: number, shape: number, restart: boolean) =>
  `<w:num w:numId="${id}"><w:abstractNumId w:val="${shape}"/>` +
  (restart
    ? '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride>'
    : '') +
  '</w:num>';

/** Bullets are list 1; every run of numbered lines gets its own, from 2 up. */
const numbering = (lists: number) =>
  `${XML}<w:numbering ${W}>${list(1, 'bullet', '•')}${list(2, 'decimal', '%1.')}` +
  num(1, 1, false) +
  Array.from({ length: lists }, (_, i) => num(i + 2, 2, true)).join('') +
  '</w:numbering>';

const override = (part: string, kind: string) =>
  `<Override PartName="/word/${part}.xml" ContentType="${TYPE}.${kind}+xml"/>`;

const TYPES =
  `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  override('document', 'document.main') +
  override('styles', 'styles') +
  override('numbering', 'numbering') +
  '</Types>';

const relationships = (targets: [string, string][]) =>
  `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  targets
    .map(
      ([type, target], i) =>
        `<Relationship Id="rId${i + 1}" Type="${REL}/${type}" Target="${target}"/>`,
    )
    .join('') +
  '</Relationships>';

export function makeWord(markdown: string): Uint8Array {
  let lists = 0;
  let inList = false;
  const body = parseMarkdown(markdown)
    .map((block) => {
      if (block.type === 'number' && !inList) {
        lists++;
        inList = true;
      }
      // Bullets and code between steps belong to them: counting goes on.
      if (!['number', 'bullet', 'code'].includes(block.type)) inList = false;
      return blockXml(block, lists + 1);
    })
    .join('');
  const parts: Record<string, string> = {
    '[Content_Types].xml': TYPES,
    '_rels/.rels': relationships([['officeDocument', 'word/document.xml']]),
    'word/document.xml': `${XML}<w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`,
    'word/styles.xml': STYLES,
    'word/numbering.xml': numbering(lists),
    'word/_rels/document.xml.rels': relationships([
      ['styles', 'styles.xml'],
      ['numbering', 'numbering.xml'],
    ]),
  };
  return writeZip(
    Object.entries(parts).map(([name, text]) => ({
      name,
      data: new TextEncoder().encode(text),
    })),
  );
}
