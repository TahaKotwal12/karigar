/** Loads the PDF libraries (out/pdf.js) the first time a PDF is touched. */
import { join } from 'node:path';
import type { PdfPort } from '../core/ports';

function lazyPdf(file: string): PdfPort {
  let loaded: PdfPort | undefined;
  const load = () =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- loading late is the point
    (loaded ??= (require(file) as { pdfPort: PdfPort }).pdfPort);
  return {
    text: async (data) => load().text(data),
    make: async (markdown) => load().make(markdown),
  };
}

export const bundledPdf = lazyPdf(join(__dirname, 'pdf.js'));
