/** Turns each tool's zod input schema into the JSON Schema providers expect. */
import * as z from 'zod';
import type { ToolDefinition } from '../providers/types';
import type { ToolSpec } from '../types';

export function toToolDefinitions(tools: readonly ToolSpec[]): ToolDefinition[] {
  return tools.map(({ name, description, inputSchema, jsonSchema }) => {
    if (jsonSchema) return { name, description, inputSchema: jsonSchema };
    const schema = z.toJSONSchema(inputSchema, { io: 'input' });
    delete schema.$schema;
    return { name, description, inputSchema: schema as Record<string, unknown> };
  });
}
