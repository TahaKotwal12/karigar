/**
 * Just enough of the zip format for Office files, which are zip folders of XML.
 * No zip64 and no passwords: Office does not use them for ordinary documents.
 */
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { DocumentError } from '../errors';

/** A tiny file can unpack into gigabytes: these stop that. */
const MAX_PART = 20 * 1024 * 1024;
const MAX_TOTAL = 60 * 1024 * 1024;
const END = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const UTF8_NAMES = 0x0800;

export interface Zip {
  names: string[];
  /** undefined when there is no such part. */
  text(name: string): string | undefined;
}

interface Entry {
  method: number;
  size: number;
  at: number;
}

function endOfDirectory(view: DataView): number {
  const first = Math.max(0, view.byteLength - 22 - 0xffff);
  for (let at = view.byteLength - 22; at >= first; at--) {
    if (view.getUint32(at, true) === END) return at;
  }
  throw new DocumentError('damaged');
}

function entries(data: Uint8Array): Map<string, Entry> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const end = endOfDirectory(view);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const found = new Map<string, Entry>();
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== CENTRAL) throw new DocumentError('damaged');
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(data.subarray(at + 46, at + 46 + nameLength));
    found.set(name, {
      method: view.getUint16(at + 10, true),
      size: view.getUint32(at + 20, true),
      at: view.getUint32(at + 42, true),
    });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return found;
}

function unpack(data: Uint8Array, entry: Entry): Uint8Array {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (view.getUint32(entry.at, true) !== LOCAL) throw new DocumentError('damaged');
  const start =
    entry.at +
    30 +
    view.getUint16(entry.at + 26, true) +
    view.getUint16(entry.at + 28, true);
  const packed = data.subarray(start, start + entry.size);
  if (entry.method === 0) return packed;
  if (entry.method !== 8) throw new DocumentError('damaged');
  return inflateRawSync(packed, { maxOutputLength: MAX_PART });
}

export function readZip(data: Uint8Array): Zip {
  let found: Map<string, Entry>;
  try {
    found = entries(data);
  } catch (error) {
    // Reading past the end means the numbers inside are wrong.
    throw new DocumentError('damaged', { cause: error });
  }
  let total = 0;
  return {
    names: [...found.keys()],
    text(name) {
      const entry = found.get(name);
      if (!entry) return undefined;
      let part: Uint8Array;
      try {
        part = unpack(data, entry);
      } catch (error) {
        const big = (error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE';
        throw new DocumentError(big ? 'large' : 'damaged', { cause: error });
      }
      total += part.length;
      if (part.length > MAX_PART || total > MAX_TOTAL) throw new DocumentError('large');
      return new TextDecoder().decode(part);
    },
  };
}

const TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of data) c = (TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** The fields shared by a part's own header and its line in the directory. */
function header(
  size: number,
  from: number,
  data: Uint8Array,
  packed: number,
  name: number,
) {
  const out = Buffer.alloc(size);
  out.writeUInt16LE(20, from);
  out.writeUInt16LE(UTF8_NAMES, from + 2);
  out.writeUInt16LE(8, from + 4);
  // A fixed date (1 January 2020), so the same words give the same file.
  out.writeUInt16LE(0x5021, from + 8);
  out.writeUInt32LE(crc32(data), from + 10);
  out.writeUInt32LE(packed, from + 14);
  out.writeUInt32LE(data.length, from + 18);
  out.writeUInt16LE(name, from + 22);
  return out;
}

export function writeZip(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let at = 0;
  for (const { name, data } of files) {
    const label = Buffer.from(name, 'utf8');
    const packed = deflateRawSync(data);
    const local = header(30, 4, data, packed.length, label.length);
    local.writeUInt32LE(LOCAL, 0);
    parts.push(local, label, packed);
    const central = header(46, 6, data, packed.length, label.length);
    central.writeUInt32LE(CENTRAL, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt32LE(at, 42);
    directory.push(central, label);
    at += local.length + label.length + packed.length;
  }
  const listing = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(listing.length, 12);
  end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, listing, end]));
}
