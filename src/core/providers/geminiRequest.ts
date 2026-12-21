/** Turns Karigar's chat request into a generateContent body. */
import * as z from 'zod';
import type { Block, Message } from '../types';
import { toGeminiSchema } from './geminiSchema';
import type { ChatRequest, ToolDefinition } from './types';

export interface GeminiRequestOptions {
  /** Asks for a readable summary of the thinking. */
  showThinking?: boolean;
}

type Part = Record<string, unknown>;

// Opaque to us: it must go back on the same part it arrived on.
const signed = z.object({
  thoughtSignature: z.string().min(1),
  thought: z.boolean().optional(),
});

function wirePart(block: Block, toolNames: Map<string, string>): Part[] {
  switch (block.type) {
    case 'text':
      return block.text ? [{ text: block.text }] : [];
    case 'image':
      return [{ inlineData: { mimeType: block.mediaType, data: block.data } }];
    case 'tool_use': {
      const { id, name, input } = block;
      toolNames.set(id, name);
      const isObject = typeof input === 'object' && input && !Array.isArray(input);
      const known = signed.safeParse(block.providerData);
      return [
        {
          functionCall: { id, name, args: isObject ? input : {} },
          ...(known.success && { thoughtSignature: known.data.thoughtSignature }),
        },
      ];
    }
    case 'tool_result': {
      const { toolUseId: id, content, isError } = block;
      return [
        {
          functionResponse: {
            id,
            name: toolNames.get(id) ?? 'unknown_tool',
            response: isError ? { error: content } : { output: content },
          },
        },
      ];
    }
    case 'reasoning': {
      // Thinking without a signature (or from another provider) is not sent back.
      const known = signed.safeParse(block.providerData);
      if (!known.success) return [];
      const { thought, thoughtSignature } = known.data;
      return [{ text: block.text, ...(thought && { thought }), thoughtSignature }];
    }
  }
}

function wireContents(messages: Message[]) {
  const toolNames = new Map<string, string>();
  const contents: { role: 'user' | 'model'; parts: Part[] }[] = [];
  for (const message of messages) {
    const role = message.role === 'assistant' ? 'model' : 'user';
    const parts = message.content.flatMap((block) => wirePart(block, toolNames));
    if (!parts.length) continue;
    const last = contents.at(-1);
    if (last?.role === role) last.parts.push(...parts);
    else contents.push({ role, parts });
  }
  return contents;
}

function declaration({ name, description, inputSchema }: ToolDefinition) {
  const parameters = toGeminiSchema(inputSchema);
  // A tool without arguments must leave `parameters` out.
  const empty =
    parameters.type === 'OBJECT' &&
    !Object.keys((parameters.properties as object | undefined) ?? {}).length;
  return { name, description, ...(!empty && { parameters }) };
}

export function buildGenerateBody(request: ChatRequest, options: GeminiRequestOptions) {
  const { system, messages, tools, temperature, maxOutput } = request;
  const generationConfig = {
    ...(temperature !== undefined && { temperature }),
    ...(maxOutput !== undefined && { maxOutputTokens: maxOutput }),
    ...(options.showThinking && { thinkingConfig: { includeThoughts: true } }),
  };
  return {
    ...(system && { systemInstruction: { parts: [{ text: system }] } }),
    contents: wireContents(messages),
    ...(tools?.length && {
      tools: [{ functionDeclarations: tools.map(declaration) }],
    }),
    ...(Object.keys(generationConfig).length && { generationConfig }),
  };
}
