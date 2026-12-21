/** Turns a chosen or pasted file into what is sent: a name and base64 text. */
import { MAX_FILE_CHARS, MAX_PICTURE_CHARS } from '../protocol';

export interface Picture {
  name: string;
  data: string;
  mediaType: string;
}

export const KINDS = ['image/png', 'image/jpeg', 'image/webp'];
/** Providers refuse very large pictures, and gain nothing from them. */
const LONGEST_SIDE = 2000;

export const NOT_A_PICTURE = 'That file was not added. Pick a PNG, JPEG or WebP picture.';
export const FILE_TOO_LARGE = 'That file is too large. Pick one under 10 MB.';
export const TOO_LARGE = 'That picture is too large. Pick a smaller screenshot.';
export const UNREADABLE = 'That file could not be read. Try again.';

function dataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(UNREADABLE));
    reader.readAsDataURL(file);
  });
}

/** A smaller copy when a side is too long; the file itself otherwise. */
async function fit(file: File): Promise<Blob> {
  if (typeof createImageBitmap !== 'function') return file;
  const bitmap = await createImageBitmap(file).catch(() => undefined);
  if (!bitmap) return file;
  const scale = LONGEST_SIDE / Math.max(bitmap.width, bitmap.height);
  if (scale >= 1) return file;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const page = canvas.getContext('2d');
  if (!page) return file;
  // See-through parts would turn black in a JPEG and hide dark words.
  page.fillStyle = 'white';
  page.fillRect(0, 0, canvas.width, canvas.height);
  page.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const smaller = await new Promise<Blob | null>((done) =>
    canvas.toBlob(done, 'image/jpeg', 0.9),
  );
  return smaller ?? file;
}

/** A document or text file goes as it is; the extension reads it. */
async function readOther(
  file: File,
): Promise<{ picture: Picture } | { problem: string }> {
  // Checked first: reading a huge file would freeze the panel.
  if (file.size > (MAX_FILE_CHARS / 4) * 3) return { problem: FILE_TOO_LARGE };
  try {
    const [, data = ''] = (await dataUrl(file)).split(',');
    if (!data) return { problem: UNREADABLE };
    const name = file.name.slice(-100) || 'file';
    return { picture: { name, data, mediaType: 'file' } };
  } catch {
    return { problem: UNREADABLE };
  }
}

export async function readAttachment(
  file: File,
): Promise<{ picture: Picture } | { problem: string }> {
  // SVG is a drawing written as text, so it goes as a text file.
  const picture = file.type.startsWith('image/') && file.type !== 'image/svg+xml';
  return picture ? readPicture(file) : readOther(file);
}

export async function readPicture(
  file: File,
): Promise<{ picture: Picture } | { problem: string }> {
  if (!KINDS.includes(file.type)) return { problem: NOT_A_PICTURE };
  try {
    const url = await dataUrl(await fit(file));
    const [head = '', data = ''] = url.split(',');
    if (!data) return { problem: UNREADABLE };
    if (data.length > MAX_PICTURE_CHARS) return { problem: TOO_LARGE };
    const mediaType = /^data:([^;]+)/.exec(head)?.[1] ?? file.type;
    return { picture: { name: file.name.slice(0, 100) || 'picture', data, mediaType } };
  } catch {
    return { problem: UNREADABLE };
  }
}
