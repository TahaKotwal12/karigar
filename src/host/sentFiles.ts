/** The documents that came with a message from the screen, turned into words. */
import type { AttachedFile } from '../core/documents/attach';
import { documentKind, documentText } from '../core/documents/read';
import { DocumentError } from '../core/errors';
import type { PdfPort } from '../core/ports';
import { isBinary } from '../core/tools/access';

export interface SentFile {
  name: string;
  /** base64 */
  data: string;
}

const MAX_BYTES = 10 * 1024 * 1024;

/** One line, no quotes: it is written into the message to the model. */
const safeName = (name: string) => name.replace(/[\x00-\x1f"<>]/g, ' ').slice(0, 100);

async function words(name: string, data: Uint8Array, pdf?: PdfPort): Promise<string> {
  if (data.length > MAX_BYTES) throw new DocumentError('large');
  if (documentKind(name)) return documentText(name, data, pdf);
  if (isBinary(data)) throw new DocumentError('kind');
  return new TextDecoder().decode(data);
}

export async function readFiles(
  sent: readonly SentFile[],
  pdf?: PdfPort,
): Promise<{ files: AttachedFile[] } | { problem: string }> {
  const files: AttachedFile[] = [];
  for (const { name, data } of sent) {
    const label = safeName(name);
    try {
      const text = await words(label, Buffer.from(data, 'base64'), pdf);
      files.push({ name: label, text });
    } catch (error) {
      if (!(error instanceof DocumentError)) throw error;
      return { problem: `${label}: ${error.userMessage}` };
    }
  }
  return { files };
}
