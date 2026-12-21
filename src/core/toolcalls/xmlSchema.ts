/** How a tool's JSON Schema maps to XML tags. Used to write and to read calls. */

export type Schema = Record<string, unknown>;

export interface Field {
  /** Parameter name in the tool input. */
  name: string;
  /** Tag written in the text: a list "edits" is written as repeated <edit>. */
  tag: string;
  list: boolean;
  required: boolean;
  /** Schema of one value (of one item, for a list). */
  schema: Schema;
}

/** Text whose spaces and line breaks matter. Everything else is trimmed. */
export const RAW_TEXT = new Set(['content', 'search', 'replace']);

export function fieldsOf(schema: Schema): Field[] {
  const properties = (schema.properties ?? {}) as Record<string, Schema>;
  const required = (schema.required ?? []) as string[];
  return Object.entries(properties).map(([name, value]) => {
    const list = value.type === 'array';
    return {
      name,
      tag: list ? name.replace(/s$/, '') : name,
      list,
      required: required.includes(name),
      schema: list ? ((value.items ?? {}) as Schema) : value,
    };
  });
}
