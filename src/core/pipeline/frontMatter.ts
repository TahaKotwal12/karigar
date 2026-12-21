/**
 * Reads the small "front matter" block at the top of a role file:
 *
 *   ---
 *   tools: [read_file, search_files]
 *   maxIterations: 10
 *   ---
 *
 * Only what role files need: `key: value` lines, text in quotes, numbers, true or
 * false, and lists written as [a, b] or as "- item" lines. Mistakes come back as
 * plain words with a line number, never as a crash.
 */
export type FrontValue = string | number | boolean | string[];

export type FrontMatter =
  | { ok: true; data: Record<string, FrontValue>; body: string }
  | { ok: false; error: string };

const MAX_LINES = 40;
const KEY = /^[A-Za-z][\w-]{0,40}$/;

function scalar(text: string): string | number | boolean {
  const value = text.trim();
  const quoted = /^(["'])(.*)\1$/.exec(value);
  if (quoted) return quoted[2] ?? '';
  if (/^\d{1,9}$/.test(value)) return Number(value);
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}

function inlineList(text: string): string[] | undefined {
  const match = /^\[(.*)\]$/.exec(text.trim());
  if (!match) return undefined;
  const inside = (match[1] ?? '').trim();
  return inside ? inside.split(',').map((item) => String(scalar(item))) : [];
}

export function parseFrontMatter(source: string): FrontMatter {
  const text = source.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  if (!text.startsWith('---\n')) {
    return { ok: true, data: {}, body: text.trim() };
  }
  const end = text.indexOf('\n---', 3);
  const closes = end >= 0 && /^(\n|$)/.test(text.slice(end + 4, end + 5) || '\n');
  if (!closes) {
    return {
      ok: false,
      error:
        'The block at the top starts with "---" but never ends with a line holding only "---".',
    };
  }
  const lines = text.slice(4, end).split('\n');
  if (lines.length > MAX_LINES) {
    return {
      ok: false,
      error: `The block at the top is longer than ${MAX_LINES} lines.`,
    };
  }
  const data: Record<string, FrontValue> = {};
  let listKey: string | undefined;
  for (const [index, line] of lines.entries()) {
    const where = `line ${index + 2}`;
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const item = /^\s+-\s+(.*)$/.exec(line) ?? /^-\s+(.*)$/.exec(line);
    if (item && listKey) {
      const list = data[listKey];
      if (Array.isArray(list)) list.push(String(scalar(item[1] ?? '')));
      continue;
    }
    const pair = /^([^:\s][^:]*):(?:\s+(.*))?$/.exec(line);
    const key = pair?.[1]?.trim() ?? '';
    if (!pair || !KEY.test(key)) {
      return { ok: false, error: `${where}: expected "name: value".` };
    }
    if (Object.hasOwn(data, key))
      return { ok: false, error: `${where}: "${key}" appears twice.` };
    const rest = (pair[2] ?? '').trim();
    listKey = undefined;
    if (rest === '') {
      data[key] = [];
      listKey = key;
    } else {
      data[key] = inlineList(rest) ?? scalar(rest);
    }
  }
  const body = text
    .slice(end + 4)
    .replace(/^\n/, '')
    .trim();
  return { ok: true, data, body };
}
