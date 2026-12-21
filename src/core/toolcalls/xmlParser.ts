/**
 * Finds the first tool call in a model's text. Prose before it streams out at
 * once; everything from the opening tag on is kept back and read when the reply
 * ends, so the result does not depend on how the text was cut into pieces.
 *
 * It fails closed, because a wrong call can damage files or run a command that
 * the model was only quoting: the tag must start a line outside any code fence,
 * and nothing but further tool calls may follow the call.
 */
import { ToolCallError, type ToolCallProblem } from '../errors';
import { newId } from '../ids';
import type { ToolDefinition } from '../providers/types';
import type { ToolCall } from '../types';
import { fieldsOf, RAW_TEXT, type Field, type Schema } from './xmlSchema';

export interface ParseEnd {
  /** Prose still held back. */
  text: string;
  call?: ToolCall;
  error?: ToolCallError;
}

class Reader {
  at = 0;
  constructor(
    readonly source: string,
    private readonly tool: string,
  ) {}

  fail(problem: ToolCallProblem, detail: string): never {
    throw new ToolCallError(
      problem,
      `Your ${this.tool} call could not be read: ${detail} ` +
        'Send the whole tool call again, with every tag closed.',
    );
  }

  /** The spaces before the current position, if they start its line. */
  indent(): string {
    const line = this.source.slice(this.source.lastIndexOf('\n', this.at) + 1, this.at);
    return /^[ \t]*$/.test(line) ? line : '';
  }

  space(): void {
    while (/\s/.test(this.source[this.at] ?? '')) this.at++;
  }

  take(text: string): boolean {
    if (!this.source.startsWith(text, this.at)) return false;
    this.at += text.length;
    return true;
  }

  /**
   * Text up to `</tag>`. Code may contain that tag itself, so the real one is the
   * first that is followed by something that can come next.
   */
  rawUntil(tag: string, next: string[]): string {
    const close = `</${tag}>`;
    const start = this.at;
    for (
      let end = this.source.indexOf(close, start);
      end >= 0;
      end = this.source.indexOf(close, end + 1)
    ) {
      this.at = end + close.length;
      this.space();
      if (next.some((n) => this.source.startsWith(n, this.at))) {
        return this.source.slice(start, end);
      }
    }
    return this.fail('unclosed', `"${close}" is missing or in the wrong place.`);
  }
}

function convert(text: string, field: Field, indent: string): unknown {
  const type = field.schema.type;
  if (type === 'string' || type === undefined) {
    if (!RAW_TEXT.has(field.name)) return text.trim();
    // The line breaks next to the tags are layout, not part of the text.
    const value = text.replace(/^\r?\n/, '');
    const layout = indent && value.endsWith(`\n${indent}`);
    return layout ? value.slice(0, -indent.length) : value;
  }
  const trimmed = text.trim();
  if (type === 'boolean' && /^(true|false)$/.test(trimmed)) return trimmed === 'true';
  try {
    const value: unknown = JSON.parse(trimmed);
    return value;
  } catch {
    // Left as text: the tool's own input check will explain what is wrong.
    return trimmed;
  }
}

/** Reads the fields of one block up to and including `</tag>`. */
function readBlock(reader: Reader, schema: Schema, tag: string): Schema {
  const fields = fieldsOf(schema);
  const result: Schema = {};
  const close = `</${tag}>`;
  for (;;) {
    reader.space();
    if (reader.take(close)) break;
    if (reader.at >= reader.source.length) {
      reader.fail('unclosed', `"${close}" is missing.`);
    }
    const opened = /^<([A-Za-z_][\w-]*)>/.exec(reader.source.slice(reader.at));
    if (!opened?.[1]) reader.fail('malformed', 'there is text outside a parameter tag.');
    const name = opened[1];
    const field = fields.find((f) => f.tag === name || f.name === name);
    if (!field) reader.fail('unknown_parameter', `there is no parameter "${name}".`);
    if (!field.list && field.name in result) {
      reader.fail('malformed', `"${name}" is given twice.`);
    }
    const indent = reader.indent();
    reader.at += opened[0].length;

    let value: unknown;
    if (field.schema.type === 'object' && field.schema.properties) {
      value = readBlock(reader, field.schema, name);
    } else {
      const open = fields
        .map((f) => `<${f.tag}>`)
        .concat(fields.map((f) => `<${f.name}>`));
      value = convert(reader.rawUntil(name, [close, ...open]), field, indent);
    }
    if (field.list) {
      const items = (result[field.name] ?? []) as unknown[];
      result[field.name] = items.concat(value);
    } else result[field.name] = value;
  }
  const missing = fields.find((f) => f.required && !(f.name in result));
  if (missing) {
    reader.fail('missing_parameter', `the parameter "${missing.tag}" is missing.`);
  }
  return result;
}

/** Where the text stands: inside a code fence, and what the current line holds. */
interface Position {
  /** The marker that opened the fence, empty outside one. */
  fence: string;
  line: string;
}

/** A fence closes only on the same character, at least as long as it opened. */
function nextFence(fence: string, line: string): string {
  const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
  if (!marker) return fence;
  if (!fence) return marker;
  return marker.startsWith(fence) ? '' : fence;
}

function advance({ fence, line }: Position, text: string): Position {
  const lines = (line + text).split('\n');
  const last = lines.pop() ?? '';
  // Only the start of a line matters, so a very long one is not kept whole.
  const start = last.trimStart();
  const run = /^(`+|~+)?/.exec(start)?.[0] ?? '';
  return { fence: lines.reduce(nextFence, fence), line: start.slice(0, run.length + 1) };
}

const canStartCall = ({ fence, line }: Position) => !fence && line === '';

/** Anything after the call other than more calls puts the call itself in doubt. */
function checkRest(reader: Reader, tools: readonly ToolDefinition[]): void {
  for (;;) {
    reader.space();
    if (reader.at >= reader.source.length) return;
    const next = tools.find((t) => reader.take(`<${t.name}>`));
    if (!next) {
      reader.fail(
        'malformed',
        'there is text after it. Write nothing after the closing tag.',
      );
    }
    readBlock(reader, next.inputSchema, next.name);
  }
}

export class XmlCallParser {
  private pending = '';
  private position: Position = { fence: '', line: '' };
  private tool?: ToolDefinition;

  constructor(private readonly tools: readonly ToolDefinition[]) {}

  /** Takes more text and returns the part that is safe to show. */
  push(chunk: string): string {
    this.pending += chunk;
    if (this.tool) return '';
    let position = this.position;
    let seen = 0;
    for (
      let at = this.pending.indexOf('<');
      at >= 0;
      at = this.pending.indexOf('<', at + 1)
    ) {
      position = advance(position, this.pending.slice(seen, at));
      seen = at;
      if (!canStartCall(position)) continue;
      const rest = this.pending.slice(at);
      const found = this.tools.find((t) => rest.startsWith(`<${t.name}>`));
      if (found) {
        this.tool = found;
        const shown = this.pending.slice(0, at);
        this.pending = rest;
        return shown;
      }
      // Could still become a tag when more arrives.
      if (this.tools.some((t) => `<${t.name}>`.startsWith(rest))) {
        return this.release(at);
      }
    }
    return this.release(this.pending.length);
  }

  private release(length: number): string {
    const shown = this.pending.slice(0, length);
    this.pending = this.pending.slice(length);
    this.position = advance(this.position, shown);
    return shown;
  }

  end(): ParseEnd {
    const { tool, pending } = this;
    if (!tool) return { text: pending };
    const reader = new Reader(pending, tool.name);
    reader.at = tool.name.length + 2;
    try {
      const input = readBlock(reader, tool.inputSchema, tool.name);
      checkRest(reader, this.tools);
      return { text: '', call: { id: `call_${newId()}`, name: tool.name, input } };
    } catch (error) {
      if (error instanceof ToolCallError) return { text: '', error };
      throw error;
    }
  }
}
