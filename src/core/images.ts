/** Pictures a person gives the model: which kinds, how big, and in what form. */
import { ImageError } from './errors';
import type { Block } from './types';

/** The strictest provider takes 5 MB once the picture is written as text (a third longer). */
export const MAX_IMAGE_BYTES = 3.75 * 1024 * 1024;
const MAX_NAME = 100;

export type ImageBlock = Extract<Block, { type: 'image' }>;
export type ImageType = ImageBlock['mediaType'];

const starts = (data: Uint8Array, bytes: number[], at = 0) =>
  bytes.every((byte, i) => data[at + i] === byte);

/** Reads the file's own first bytes: a name can say anything. */
function kindOf(data: Uint8Array): ImageType | undefined {
  if (starts(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (starts(data, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  const riff = starts(data, [0x52, 0x49, 0x46, 0x46]);
  if (riff && starts(data, [0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  return undefined;
}

export function imageBlock(data: Uint8Array, name: string): ImageBlock {
  const mediaType = kindOf(data);
  if (!mediaType) throw new ImageError('kind');
  if (data.length > MAX_IMAGE_BYTES) throw new ImageError('size');
  return {
    type: 'image',
    mediaType,
    data: Buffer.from(data).toString('base64'),
    name: name.replace(/[\x00-\x1f]+/g, ' ').slice(0, MAX_NAME),
  };
}

const NOTE_END = '" was attached here. Pictures are not saved with the chat.]';

/** What stands in for a picture that is no longer there. */
export const savedPictureNote = (name: string) => `[A picture "${name}${NOTE_END}`;
export const isSavedPictureNote = (text: string) =>
  text.startsWith('[A picture "') && text.endsWith(NOTE_END);
