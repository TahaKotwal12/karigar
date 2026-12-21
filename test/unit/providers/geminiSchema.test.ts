import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import { toGeminiSchema } from '../../../src/core/providers/geminiSchema';

const str = { type: 'STRING' };

describe('geminiSchema', () => {
  it.each([
    ['a string', { type: 'string' }, str],
    [
      'an integer with limits',
      { type: 'integer', minimum: 1, maximum: 9 },
      { type: 'INTEGER', minimum: 1, maximum: 9 },
    ],
    [
      'text limits as strings',
      { type: 'string', minLength: 1, maxLength: 5, pattern: 'a' },
      { type: 'STRING', minLength: '1', maxLength: '5', pattern: 'a' },
    ],
    [
      'array limits',
      { type: 'array', items: { type: 'string' }, minItems: 1 },
      { type: 'ARRAY', items: str, minItems: '1' },
    ],
    ['an array without items', { type: 'array' }, { type: 'ARRAY', items: str }],
    [
      'unknown keywords',
      { type: 'string', $schema: 'x', examples: [1], exclusiveMinimum: 0 },
      str,
    ],
    [
      'a known format',
      { type: 'string', format: 'date-time' },
      { type: 'STRING', format: 'date-time' },
    ],
    ['an unknown format', { type: 'string', format: 'uri' }, str],
    [
      'a nullable type list',
      { type: ['string', 'null'] },
      { type: 'STRING', nullable: true },
    ],
    [
      'anyOf with null',
      { anyOf: [{ type: 'string' }, { type: 'null' }], description: 'd' },
      { type: 'STRING', nullable: true, description: 'd' },
    ],
    [
      'oneOf',
      { oneOf: [{ type: 'string' }, { type: 'number' }] },
      { anyOf: [str, { type: 'NUMBER' }] },
    ],
    [
      'several types',
      { type: ['string', 'number'] },
      { anyOf: [str, { type: 'NUMBER' }] },
    ],
    ['const', { type: 'string', const: 'a' }, { type: 'STRING', enum: ['a'] }],
    ['a string enum', { enum: ['a', 'b'] }, { type: 'STRING', enum: ['a', 'b'] }],
    [
      'a number enum',
      { type: 'number', enum: [1, 2] },
      { type: 'NUMBER', description: 'Allowed values: 1, 2' },
    ],
    ['no type at all', {}, str],
    [
      'allOf',
      {
        allOf: [
          { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] },
          { properties: { b: { type: 'string' } }, required: ['b'] },
        ],
      },
      { type: 'OBJECT', properties: { a: str, b: str }, required: ['a', 'b'] },
    ],
    [
      'a reference',
      {
        type: 'object',
        properties: { a: { $ref: '#/$defs/n' } },
        $defs: { n: { type: 'string' } },
      },
      { type: 'OBJECT', properties: { a: str } },
    ],
    [
      'stray required names',
      {
        type: 'object',
        properties: { a: { type: 'string' } },
        required: ['a', 'zz'],
        additionalProperties: false,
      },
      { type: 'OBJECT', properties: { a: str }, required: ['a'] },
    ],
  ])('converts %s', (_name, input, expected) => {
    expect(toGeminiSchema(input)).toEqual(expected);
  });

  it('stops at a reference that points back to itself', () => {
    const schema = {
      $ref: '#/$defs/n',
      $defs: { n: { type: 'array', items: { $ref: '#/$defs/n' } } },
    };

    expect(JSON.stringify(toGeminiSchema(schema)).length).toBeLessThan(2000);
  });

  it('converts what zod produces', () => {
    const input = z.object({
      path: z.string().describe('File'),
      depth: z.number().int().optional(),
      mode: z.enum(['a', 'b']).nullable(),
    });

    expect(toGeminiSchema(z.toJSONSchema(input))).toMatchObject({
      type: 'OBJECT',
      properties: {
        path: { type: 'STRING', description: 'File' },
        depth: { type: 'INTEGER' },
        mode: { type: 'STRING', enum: ['a', 'b'], nullable: true },
      },
      required: ['path', 'mode'],
    });
  });
});

describe('geminiSchema odd input', () => {
  const str = { type: 'STRING' };
  const a = { a: { type: 'string' } };
  const wanted = { type: 'OBJECT', properties: { a: str } };

  it.each([
    [
      'anyOf that only adds rules',
      { type: 'object', properties: a, anyOf: [{ required: ['a'] }] },
      wanted,
    ],
    [
      'oneOf of rules inside a property',
      {
        type: 'object',
        properties: {
          n: { type: 'object', properties: a, oneOf: [{ required: ['a'] }] },
        },
      },
      { type: 'OBJECT', properties: { n: wanted } },
    ],
    ['only null', { type: ['null'] }, { type: 'STRING', nullable: true }],
    [
      'an untyped number enum',
      { enum: [1, 2] },
      { type: 'INTEGER', description: 'Allowed values: 1, 2' },
    ],
    [
      'an untyped boolean const',
      { const: true },
      { type: 'BOOLEAN', description: 'Allowed values: true' },
    ],
    [
      'required that is not a list',
      { allOf: [{ type: 'object', properties: a, required: true }] },
      wanted,
    ],
    [
      'required objects on both sides',
      { required: { a: 1 }, properties: a, allOf: [{}] },
      wanted,
    ],
    [
      'definitions next to $defs',
      {
        type: 'object',
        properties: { a: { $ref: '#/definitions/x~1y' } },
        $defs: {},
        definitions: { 'x/y': { type: 'number' } },
      },
      { type: 'OBJECT', properties: { a: { type: 'NUMBER' } } },
    ],
  ])('copes with %s', (_name, input, expected) => {
    expect(toGeminiSchema(input)).toEqual(expected);
  });

  it.each([2, 4, 20])('stays small with %i references to itself', (branches) => {
    const properties = Object.fromEntries(
      Array.from({ length: branches }, (_, i) => [`p${i}`, { $ref: '#' }]),
    );

    const out = toGeminiSchema({ type: 'object', properties });

    expect(JSON.stringify(out).length).toBeLessThan(5000);
  });

  it('stays small when references fan out without a cycle', () => {
    const $defs = Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => {
        const next = { $ref: `#/$defs/d${i + 1}` };
        return [`d${i}`, { type: 'object', properties: { a: next, b: next, c: next } }];
      }),
    );

    const out = toGeminiSchema({ $ref: '#/$defs/d0', $defs });

    expect(JSON.stringify(out).length).toBeLessThan(200_000);
  });
});
