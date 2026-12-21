/** How a text file is laid out, so that saving it does not quietly change that. */

export const BOM = '﻿';

export interface TextFormat {
  bom: boolean;
  /** The more common line ending; undefined when the file has only one line. */
  eol?: '\n' | '\r\n';
  finalNewline: boolean;
}

export const stripBom = (text: string) => (text.startsWith(BOM) ? text.slice(1) : text);
export const toLf = (text: string) => text.replace(/\r\n/g, '\n');

export function formatOf(text: string): TextFormat {
  const body = stripBom(text);
  const crlf = body.split('\r\n').length - 1;
  const lf = body.split('\n').length - 1 - crlf;
  return {
    bom: body !== text,
    ...(crlf + lf > 0 && { eol: crlf > lf ? '\r\n' : '\n' }),
    finalNewline: body.endsWith('\n'),
  };
}

/** Puts the byte order mark and final newline back the way the file had them. */
export function restore(body: string, format: TextFormat): string {
  let out = body;
  if (format.finalNewline && out && !out.endsWith('\n')) out += format.eol ?? '\n';
  if (!format.finalNewline) out = out.replace(/\r?\n$/, '');
  return format.bom ? BOM + out : out;
}

/** New content for a whole file, laid out like the old one. */
export function likeBefore(before: string, content: string): string {
  const format = formatOf(before);
  let body = stripBom(content);
  if (format.eol) body = toLf(body).replace(/\n/g, format.eol);
  // An empty file has no habits to keep.
  if (!stripBom(before)) return format.bom ? BOM + body : body;
  return restore(body, format);
}
