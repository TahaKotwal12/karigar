/** The words of a Word, Excel, PowerPoint or PDF file. */
import { DocumentError } from '../errors';
import type { PdfPort } from '../ports';
import { sheetText } from './readSheet';
import { slidesText, wordText } from './readWord';
import { readZip } from './zip';

export type DocumentKind = 'docx' | 'xlsx' | 'pptx' | 'pdf' | 'old';

export function documentKind(path: string): DocumentKind | undefined {
  const ending = /\.([a-z]+)$/i.exec(path)?.[1]?.toLowerCase();
  if (ending === 'docx' || ending === 'xlsx' || ending === 'pptx' || ending === 'pdf') {
    return ending;
  }
  return ending === 'doc' || ending === 'xls' || ending === 'ppt' ? 'old' : undefined;
}

const OFFICE = { docx: wordText, xlsx: sheetText, pptx: slidesText };

/** Throws DocumentError, with words for the user, when nothing can be read. */
export async function documentText(
  name: string,
  data: Uint8Array,
  pdf?: PdfPort,
): Promise<string> {
  const kind = documentKind(name);
  if (!kind) throw new DocumentError('kind');
  if (kind === 'old') throw new DocumentError('old');
  if (kind !== 'pdf') return OFFICE[kind](readZip(data));
  if (!pdf) throw new DocumentError('nopdf');
  let text: string;
  try {
    text = (await pdf.text(data)).trim();
  } catch (error) {
    if (error instanceof DocumentError) throw error;
    throw new DocumentError('pdf', { cause: error });
  }
  if (!text) throw new DocumentError('empty');
  return text;
}
