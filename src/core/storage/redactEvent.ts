/** Hides secrets in an event before it is saved, and leaves pictures out. */
import type { Redact } from '../errors';
import { savedPictureNote } from '../images';
import { redactValue } from '../redactValue';

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * `providerData` is a signature the provider checks, so it must stay byte for
 * byte. When the text it signs had to change, it is dropped instead.
 */
function keepSignatures(original: unknown, clean: unknown): unknown {
  if (Array.isArray(original) && Array.isArray(clean)) {
    return clean.map((item, i) => keepSignatures(original[i], item));
  }
  if (!isObject(original) || !isObject(clean)) return clean;
  if (original.providerData === undefined) {
    return Object.fromEntries(
      Object.entries(clean).map(([key, item]) => [
        key,
        keepSignatures(original[key], item),
      ]),
    );
  }
  const { providerData, ...before } = original;
  const after = Object.fromEntries(
    Object.entries(clean).filter(([key]) => key !== 'providerData'),
  );
  const same = JSON.stringify(before) === JSON.stringify(after);
  return same ? { ...after, providerData } : after;
}

/**
 * Screenshots can show anything, and cleaning their text form would break them:
 * only the name is written down.
 */
function dropPictures(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(dropPictures);
  if (!isObject(value)) return value;
  if (value.type === 'image' && typeof value.data === 'string') {
    const name = typeof value.name === 'string' ? value.name : '';
    return { type: 'text', text: savedPictureNote(name) };
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, dropPictures(item)]),
  );
}

export function redactEvent<E>(event: E, redact: Redact): E {
  const kept = dropPictures(event);
  return keepSignatures(kept, redactValue(kept, redact)) as E;
}
