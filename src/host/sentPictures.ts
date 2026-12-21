/** The pictures that came with a message from the screen, checked before use. */
import { ImageError } from '../core/errors';
import { imageBlock, type ImageBlock } from '../core/images';

export interface SentPicture {
  name: string;
  /** base64 */
  data: string;
}

export function readPictures(
  sent: readonly SentPicture[],
): { pictures: ImageBlock[] } | { problem: string } {
  try {
    const pictures = sent.map(({ name, data }) =>
      imageBlock(Buffer.from(data, 'base64'), name),
    );
    return { pictures };
  } catch (error) {
    if (error instanceof ImageError) return { problem: error.userMessage };
    throw error;
  }
}
