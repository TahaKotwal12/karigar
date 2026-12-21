/** The words of a PDF, read with Mozilla's PDF.js without any screen. */
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as worker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';

const MAX_PAGES = 500;

// There is no separate worker in the extension: PDF.js runs the work right here.
(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;

export async function pdfWords(data: Uint8Array): Promise<string> {
  const loading = pdfjs.getDocument({
    // PDF.js takes the bytes for itself, so it gets a copy.
    data: new Uint8Array(data),
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  try {
    const document = await loading.promise;
    const pages: string[] = [];
    for (let n = 1; n <= Math.min(document.numPages, MAX_PAGES); n++) {
      const content = await (await document.getPage(n)).getTextContent();
      const text = content.items
        .map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : ''))
        .join('')
        .trim();
      if (text) pages.push(`## Page ${n}\n${text}`);
    }
    if (document.numPages > MAX_PAGES) pages.push('[cut off: the PDF has more pages]');
    return pages.join('\n\n');
  } finally {
    await loading.destroy();
  }
}
