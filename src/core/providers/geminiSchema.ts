/**
 * Converts JSON Schema into the smaller "Schema" object Gemini accepts for
 * function parameters. Anything it does not know is dropped, because one unknown
 * keyword makes the whole request fail. Tool inputs are still checked by Karigar.
 * https://ai.google.dev/api/caching#Schema (read 2026-12-08)
 */
type Json = Record<string, unknown>;

const TYPES = ['string', 'number', 'integer', 'boolean', 'array', 'object'];
const FORMATS = new Set(['date-time', 'enum', 'float', 'double', 'int32', 'int64']);
/** Backstops: references can make a schema grow without end. */
const MAX_DEPTH = 12;
const MAX_NODES = 500;

interface Walk {
  root: Json;
  nodes: number;
}

const isJson = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const list = (value: unknown): Json[] =>
  Array.isArray(value) ? value.filter(isJson) : [];
const names = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function resolve(ref: string, root: Json): unknown {
  if (ref === '#') return root;
  const [, group, name] = /^#\/(\$defs|definitions)\/([^/]+)$/.exec(ref) ?? [];
  if (!group || !name) return undefined;
  const defs = root[group] as Json | undefined;
  return defs?.[name.replaceAll('~1', '/').replaceAll('~0', '~')];
}

/**
 * Follows `$ref` and folds `allOf` into one plain object. `seen` holds the
 * references on the way here, so a schema cannot expand inside itself.
 */
function flatten(schema: Json, walk: Walk, seen: Set<string>, depth = 0): Json {
  if (depth > MAX_DEPTH) return { type: 'object' };
  const { $ref, allOf, ...own } = schema;
  const parts = list(allOf);
  if (typeof $ref === 'string') {
    // The root is already being expanded.
    if ($ref === '#' || seen.has($ref)) return { type: 'object' };
    seen.add($ref);
    const target = resolve($ref, walk.root);
    if (isJson(target)) parts.unshift(target);
  }
  return parts.reduce<Json>((merged, part) => {
    const next = flatten(part, walk, seen, depth + 1);
    return {
      ...next,
      ...merged,
      ...(Boolean(merged.properties || next.properties) && {
        properties: { ...(next.properties as Json), ...(merged.properties as Json) },
      }),
      ...(Boolean(merged.required || next.required) && {
        required: [...names(merged.required), ...names(next.required)],
      }),
    };
  }, own);
}

/** Branches that only add rules (say, which fields are required) have no shape. */
const SHAPE = [
  'type',
  'properties',
  'items',
  'enum',
  'const',
  '$ref',
  'allOf',
  'anyOf',
  'oneOf',
];
const hasShape = (schema: Json) => SHAPE.some((key) => key in schema);

/** The ways a value may look, with "null" reported separately. */
function choices(schema: Json): { options?: Json[]; nullable: boolean } {
  // Listed properties describe the value better than a union beside them.
  const union = schema.properties
    ? []
    : list(schema.anyOf ?? schema.oneOf).filter(hasShape);
  const types = Array.isArray(schema.type) ? schema.type : [];
  const options = union.length ? union : types.map((type) => ({ ...schema, type }));
  const real = options.filter((option) => option.type !== 'null');
  return {
    options: real.length ? real : undefined,
    nullable: real.length < options.length,
  };
}

const allowedValues = (schema: Json): unknown[] | undefined => {
  const allowed = 'const' in schema ? [schema.const] : schema.enum;
  return Array.isArray(allowed) ? allowed.filter((v) => v !== null) : undefined;
};

function typeOf(schema: Json): string {
  const { type } = schema;
  if (typeof type === 'string' && TYPES.includes(type)) return type;
  if (schema.properties) return 'object';
  if (schema.items) return 'array';
  const values = allowedValues(schema);
  if (values?.length && values.every(Number.isInteger)) return 'integer';
  if (values?.length && values.every((v) => typeof v === 'number')) return 'number';
  if (values?.length && values.every((v) => typeof v === 'boolean')) return 'boolean';
  return 'string';
}

function scalarFields(schema: Json, type: string): Json {
  const out: Json = {};
  const { format, minimum, maximum, pattern } = schema;
  if (typeof format === 'string' && FORMATS.has(format)) out.format = format;
  if (typeof minimum === 'number') out.minimum = minimum;
  if (typeof maximum === 'number') out.maximum = maximum;
  if (typeof pattern === 'string') out.pattern = pattern;
  // These are 64-bit numbers, which the API writes as strings.
  for (const key of ['minLength', 'maxLength', 'minItems', 'maxItems']) {
    if (typeof schema[key] === 'number') out[key] = String(schema[key]);
  }

  const values = allowedValues(schema);
  if (values) {
    // Only text can be listed; other values are described instead.
    if (type === 'string' && values.every((v) => typeof v === 'string')) {
      out.enum = values;
    } else {
      const note = `Allowed values: ${values.map((v) => JSON.stringify(v)).join(', ')}`;
      out.description = [schema.description, note].filter(Boolean).join('. ');
    }
  }
  return out;
}

function convert(input: Json, walk: Walk, path: Set<string>, depth: number): Json {
  const seen = new Set(path);
  const schema = flatten(input, walk, seen);
  const text: Json = {};
  for (const key of ['title', 'description']) {
    if (typeof schema[key] === 'string') text[key] = schema[key];
  }
  if (depth > MAX_DEPTH || ++walk.nodes > MAX_NODES) return { type: 'STRING', ...text };
  const child = (value: unknown) =>
    convert(isJson(value) ? value : {}, walk, seen, depth + 1);

  const { options, nullable } = choices(schema);
  const flag = (nullable || schema.nullable === true) && { nullable: true };
  if (options) {
    const converted = options.map(child);
    const [only] = converted;
    return converted.length === 1
      ? { ...only, ...text, ...flag }
      : { anyOf: converted, ...text, ...flag };
  }

  const type = typeOf(schema);
  const out: Json = {
    type: type.toUpperCase(),
    ...text,
    ...flag,
    ...scalarFields(schema, type),
  };
  if (type === 'array') {
    const items = Array.isArray(schema.items) ? schema.items[0] : schema.items;
    out.items = child(items);
  }
  if (type === 'object' && isJson(schema.properties)) {
    const entries = Object.entries(schema.properties);
    out.properties = Object.fromEntries(
      entries.map(([name, value]) => [name, child(value)]),
    );
    const known = new Set(entries.map(([name]) => name));
    const required = [...new Set(names(schema.required))].filter((name) =>
      known.has(String(name)),
    );
    if (required.length) out.required = required;
  }
  return out;
}

export function toGeminiSchema(schema: Json): Json {
  return convert(schema, { root: schema, nodes: 0 }, new Set(), 0);
}
