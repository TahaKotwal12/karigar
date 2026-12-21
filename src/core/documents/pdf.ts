/** Built as its own file (out/pdf.js): the two PDF libraries are large. */
import type { PdfPort } from '../ports';
import { pdfWords } from './pdfRead';
import { makePdf } from './pdfWrite';

export const pdfPort: PdfPort = { text: pdfWords, make: makePdf };
