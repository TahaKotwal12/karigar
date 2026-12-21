/** The pictures and files waiting to go with the next message. */
import { useEffect, useRef, useState } from 'react';
import { MAX_PICTURES, type HeldPictures } from '../protocol';
import { readAttachment, type Picture } from './readPicture';

export const TOO_MANY = `A message can carry at most ${MAX_PICTURES} files.`;

const plain = ({ name, data }: Picture) => ({ name, data });
const isFile = (item: Picture) => item.mediaType === 'file';

export function useAttachments(hold: (images: HeldPictures) => void) {
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [problem, setProblem] = useState<string>();
  /** Files still being read. */
  const [pending, setPending] = useState(0);
  /** What went with the last message, in case it is refused. */
  const last = useRef<Picture[]>([]);
  /** How many are held now, for a file that finishes reading later. */
  const held = useRef(pictures);
  held.current = pictures;
  /** Set once the person changes the list: an empty page must not wipe it. */
  const changed = useRef(false);
  const keep = useRef(hold);
  keep.current = hold;
  useEffect(() => {
    if (changed.current) keep.current(pictures as HeldPictures);
  }, [pictures]);

  return {
    pictures,
    problem,
    reading: pending > 0,
    /** What the extension kept while this page was gone. */
    receive(images: HeldPictures) {
      setPictures((now) => (now.length ? now : images));
    },
    async add(files: readonly File[]) {
      changed.current = true;
      setProblem(undefined);
      setPending((n) => n + 1);
      const added: Picture[] = [];
      for (const file of files) {
        const read = await readAttachment(file);
        if ('problem' in read) setProblem(read.problem);
        else added.push(read.picture);
      }
      if (held.current.length + added.length > MAX_PICTURES) setProblem(TOO_MANY);
      setPictures((now) => [...now, ...added].slice(0, MAX_PICTURES));
      setPending((n) => n - 1);
    },
    remove(at: number) {
      changed.current = true;
      setProblem(undefined);
      setPictures((now) => now.filter((_, i) => i !== at));
    },
    /** Hands them over to be sent. */
    take(): {
      images?: { name: string; data: string }[];
      files?: { name: string; data: string }[];
    } {
      last.current = pictures;
      if (pictures.length) changed.current = true;
      setPictures([]);
      setProblem(undefined);
      const images = pictures.filter((item) => !isFile(item)).map(plain);
      const files = pictures.filter(isFile).map(plain);
      return { ...(images.length && { images }), ...(files.length && { files }) };
    },
    /** The message was refused: never over pictures added since. */
    restore() {
      const back = last.current;
      setPictures((now) => (now.length ? now : back));
    },
  };
}

export type Attachments = ReturnType<typeof useAttachments>;
