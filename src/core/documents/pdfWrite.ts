/** A PDF made from simple Markdown, with the fonts every PDF reader has. */
import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';
import { parseMarkdown, type Block, type Run } from './markdown';

const PAGE = { width: 595, height: 842, margin: 56 };
const USABLE = PAGE.width - PAGE.margin * 2;
const HEADING_SIZES = [20, 16, 13];
const BODY = 11;

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  mono: PDFFont;
}

interface Word {
  text: string;
  font: PDFFont;
}

/** The standard fonts only draw Western letters: swap the rest and count them. */
function drawable(font: PDFFont) {
  const known = new Set(font.getCharacterSet());
  const nearest: Record<string, string> = {
    '₹': 'Rs ',
    '→': '->',
    '←': '<-',
    '✓': '[x]',
    '✔': '[x]',
    '\t': '    ',
  };
  let replaced = 0;
  const clean = (text: string) =>
    [...text]
      .map((letter) => {
        if (known.has(letter.codePointAt(0) ?? 0)) return letter;
        const close = nearest[letter];
        if (close) return close;
        replaced++;
        return '?';
      })
      .join('');
  return { clean, count: () => replaced };
}

const letterWidths = new WeakMap<PDFFont, Map<string, number>>();

/** Remembered per letter: measuring whole strings again and again is far too slow. */
function letterWidth(font: PDFFont, letter: string): number {
  let known = letterWidths.get(font);
  if (!known) letterWidths.set(font, (known = new Map()));
  let width = known.get(letter);
  if (width === undefined) {
    known.set(letter, (width = font.widthOfTextAtSize(letter, 1000) / 1000));
  }
  return width;
}

/** Words into lines no wider than `width`; a very long word is cut. */
function wrap(words: Word[], size: number, width: number): Word[][] {
  const lines: Word[][] = [[]];
  let used = 0;
  for (const { text, font } of words) {
    let start = 0;
    while (start < text.length) {
      let end = start;
      let wide = 0;
      for (; end < text.length; end++) {
        const next = letterWidth(font, text[end] ?? '') * size;
        if (end > start && wide + next > width) break;
        wide += next;
      }
      const piece = text.slice(start, end);
      start = end;
      if (used + wide > width && used > 0) {
        lines.push([]);
        used = 0;
        if (!piece.trim()) continue;
      }
      lines.at(-1)?.push({ text: piece, font });
      used += wide;
    }
  }
  return lines;
}

class Writer {
  private page: PDFPage;
  private y = PAGE.height - PAGE.margin;

  constructor(private readonly document: PDFDocument) {
    this.page = document.addPage([PAGE.width, PAGE.height]);
  }

  space(points: number): void {
    this.y -= points;
  }

  line(words: Word[], size: number, indent = 0): void {
    const height = size * 1.45;
    if (this.y - height < PAGE.margin) {
      this.page = this.document.addPage([PAGE.width, PAGE.height]);
      this.y = PAGE.height - PAGE.margin;
    }
    this.y -= height;
    let x = PAGE.margin + indent;
    for (const { text, font } of words) {
      this.page.drawText(text, { x, y: this.y, size, font });
      x += font.widthOfTextAtSize(text, size);
    }
  }
}

type Clean = (text: string) => string;

function words(runs: Run[], fonts: Fonts, clean: Clean, bold = false): Word[] {
  return runs.flatMap((run) =>
    clean(run.text)
      .split(/(\s+)/)
      .filter(Boolean)
      .map((text) => ({ text, font: bold || run.bold ? fonts.bold : fonts.regular })),
  );
}

function table(writer: Writer, rows: string[][], fonts: Fonts, clean: Clean): void {
  const columns = rows.reduce((most, row) => Math.max(most, row.length), 1);
  const width = USABLE / columns;
  rows.forEach((row, r) => {
    const cells = Array.from({ length: columns }, (_, c) =>
      wrap(words([{ text: row[c] ?? '', bold: r === 0 }], fonts, clean), 10, width - 8),
    );
    const height = Math.max(...cells.map((lines) => lines.length));
    for (let i = 0; i < height; i++) {
      // Pad each cell with spaces so the next one starts in its column.
      const line = cells.flatMap((lines) => {
        const part = lines[i] ?? [];
        const used = part.reduce((n, w) => n + w.font.widthOfTextAtSize(w.text, 10), 0);
        const space = fonts.regular.widthOfTextAtSize(' ', 10);
        const pad = ' '.repeat(Math.max(1, Math.round((width - used) / space)));
        return [...part, { text: pad, font: fonts.regular }];
      });
      writer.line(line, 10);
    }
  });
}

function draw(writer: Writer, block: Block, fonts: Fonts, clean: Clean, n: number) {
  if (block.type === 'table') return table(writer, block.rows, fonts, clean);
  if (block.type === 'code') {
    for (const text of block.lines) {
      const code = [{ text: clean(text) || ' ', font: fonts.mono }];
      for (const line of wrap(code, 9.5, USABLE)) writer.line(line, 9.5);
    }
    return;
  }
  const heading = block.type === 'heading';
  const size = heading ? (HEADING_SIZES[block.level - 1] ?? 12) : BODY;
  const mark = block.type === 'bullet' ? '•' : block.type === 'number' ? `${n}.` : '';
  const indent = mark ? 18 : 0;
  if (heading) writer.space(8);
  const lines = wrap(words(block.runs, fonts, clean, heading), size, USABLE - indent);
  lines.forEach((line, i) => {
    if (!mark || i > 0) return writer.line(line, size, indent);
    const lead = { text: mark, font: fonts.regular };
    const gap = fonts.regular.widthOfTextAtSize(mark, size);
    const space = fonts.regular.widthOfTextAtSize(' ', size);
    const pad = ' '.repeat(Math.max(1, Math.round((indent - gap) / space)));
    writer.line([lead, { text: pad, font: fonts.regular }, ...line], size);
  });
}

export async function makePdf(
  markdown: string,
): Promise<{ data: Uint8Array; replaced: number }> {
  const document = await PDFDocument.create();
  const fonts = {
    regular: await document.embedFont(StandardFonts.Helvetica),
    bold: await document.embedFont(StandardFonts.HelveticaBold),
    mono: await document.embedFont(StandardFonts.Courier),
  };
  const { clean, count } = drawable(fonts.regular);
  const writer = new Writer(document);
  let number = 0;
  for (const block of parseMarkdown(markdown)) {
    // Bullets and code between steps belong to them: counting goes on.
    if (block.type === 'number') number++;
    else if (block.type !== 'bullet' && block.type !== 'code') number = 0;
    draw(writer, block, fonts, clean, number);
    writer.space(6);
  }
  return { data: await document.save(), replaced: count() };
}
