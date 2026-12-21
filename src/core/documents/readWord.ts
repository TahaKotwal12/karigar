/** Word (.docx) and PowerPoint (.pptx) as plain text. */
import { DocumentError } from '../errors';
import { attribute, tags } from './xml';
import type { Zip } from './zip';

export function wordText(zip: Zip): string {
  const xml = zip.text('word/document.xml');
  if (xml === undefined) throw new DocumentError('damaged');
  const lines: string[] = [];
  let line = '';
  let mark = '';
  let cells: string[] = [];
  let depth = 0;
  for (const tag of tags(xml)) {
    const { name, closing } = tag;
    if (name === 'w:t' && !closing) line += tag.after;
    else if (name === 'w:tab' && !closing) line += '\t';
    else if (name === 'w:br' && !closing) line += '\n';
    else if (name === 'w:numPr' && !closing) mark ||= '- ';
    else if (name === 'w:pStyle') {
      const level = /^Heading([1-6])$/.exec(attribute(tag, 'w:val') ?? '')?.[1];
      if (level) mark = `${'#'.repeat(Number(level))} `;
    } else if (name === 'w:tbl' && !tag.empty) depth += closing ? -1 : 1;
    else if (name === 'w:tc' && closing) {
      cells.push(line.trim());
      line = '';
    } else if (name === 'w:tr' && closing) {
      lines.push(cells.join(' | '));
      cells = [];
    } else if (name === 'w:p' && closing) {
      // Inside a table the paragraphs of one cell stay on the cell's line.
      if (depth > 0) line += ' ';
      else {
        lines.push(line ? mark + line : '');
        line = '';
      }
      mark = '';
    }
  }
  return lines.join('\n').trim();
}

const numbered = (names: string[], pattern: RegExp) =>
  names
    .flatMap((name) => {
      const n = pattern.exec(name)?.[1];
      return n ? [{ name, n: Number(n) }] : [];
    })
    .sort((a, b) => a.n - b.n);

function slideText(xml: string): string {
  const lines: string[] = [];
  let line = '';
  for (const tag of tags(xml)) {
    if (tag.name === 'a:t' && !tag.closing) line += tag.after;
    else if (tag.name === 'a:p' && tag.closing) {
      if (line.trim()) lines.push(line);
      line = '';
    }
  }
  return lines.join('\n');
}

export function slidesText(zip: Zip): string {
  const slides = numbered(zip.names, /^ppt\/slides\/slide(\d+)\.xml$/);
  if (!slides.length) throw new DocumentError('damaged');
  return slides
    .map(({ name }, i) => `## Slide ${i + 1}\n${slideText(zip.text(name) ?? '')}`)
    .join('\n\n')
    .trim();
}
