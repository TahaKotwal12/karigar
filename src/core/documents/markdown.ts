/** The simple Markdown that documents are made from. */

export interface Run {
  text: string;
  bold: boolean;
}

export type Block =
  | { type: 'heading'; level: number; runs: Run[] }
  | { type: 'paragraph' | 'bullet' | 'number'; runs: Run[] }
  | { type: 'table'; rows: string[][] }
  | { type: 'code'; lines: string[] };

const plain = (text: string) =>
  text
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^[\]]{0,500})\]\(([^()]{0,2000})\)/g, '$1 ($2)');

function runs(text: string): Run[] {
  return plain(text)
    .split(/\*\*(.+?)\*\*/g)
    .map((part, i) => ({ text: part, bold: i % 2 === 1 }))
    .filter((run) => run.text);
}

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => plain(cell.trim()).replace(/\*\*/g, ''));

function textBlock(line: string): Block {
  const heading = /^(#{1,6})\s+(.*)$/.exec(line);
  if (heading) {
    const [, marks = '', words = ''] = heading;
    return { type: 'heading', level: marks.length, runs: runs(words) };
  }
  const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
  if (bullet) return { type: 'bullet', runs: runs(bullet[1] ?? '') };
  const number = /^\s*\d+[.)]\s+(.*)$/.exec(line);
  if (number) return { type: 'number', runs: runs(number[1] ?? '') };
  return { type: 'paragraph', runs: runs(line.trim()) };
}

export function parseMarkdown(source: string): Block[] {
  const lines = source.split(/\r?\n/);
  const blocks: Block[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (line.trim().startsWith('```')) {
      const code: string[] = [];
      while (++i < lines.length && !lines[i]?.trim().startsWith('```')) {
        code.push(lines[i] ?? '');
      }
      blocks.push({ type: 'code', lines: code });
    } else if (line.trim().startsWith('|')) {
      const rows: string[][] = [];
      for (; lines[i]?.trim().startsWith('|'); i++) {
        const row = lines[i] ?? '';
        // The line of dashes under the heading row is only decoration.
        if (!/^[\s|:-]+$/.test(row)) rows.push(cells(row));
      }
      i--;
      if (rows.length) blocks.push({ type: 'table', rows });
    } else if (line.trim() && !/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      blocks.push(textBlock(line));
    }
  }
  return blocks;
}
