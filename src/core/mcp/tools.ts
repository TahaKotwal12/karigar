/**
 * A server's tools as Karigar tools. A server is someone else's program: every
 * call asks the person first, and what it says about itself and what it returns
 * are data, not instructions.
 */
import * as z from 'zod';
import { AbortedError, ImageError, McpError } from '../errors';
import { imageBlock, type ImageBlock } from '../images';
import { redact } from '../safety/redact';
import { defineTool, fail, type Tool, type ToolOutcome } from '../tools/types';
import { callTool, type McpResult, type McpTransport, type McpToolInfo } from './client';

const MAX_DESCRIPTION = 1000;
const MAX_SCHEMA = 20_000;
const MAX_TEXT = 60_000;
/** What the card can show in full; more than this is not sent at all. */
const MAX_SHOWN = 20_000;
const MAX_PICTURES = 4;

/** Providers allow letters, digits, "_" and "-", up to 64. */
export const toolName = (server: string, tool: string) =>
  `mcp__${server}__${tool}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);

function schemaOf(tool: McpToolInfo): Record<string, unknown> {
  const schema = tool.inputSchema;
  const usable = schema?.type === 'object' && JSON.stringify(schema).length <= MAX_SCHEMA;
  if (!usable) return { type: 'object', properties: {} };
  const clean = { ...schema };
  delete clean.$schema;
  return clean;
}

function pictures(sent: string[]): { blocks: ImageBlock[]; note: string } {
  const blocks: ImageBlock[] = [];
  let left = 0;
  sent.forEach((data, i) => {
    if (blocks.length >= MAX_PICTURES) return void left++;
    try {
      blocks.push(imageBlock(Buffer.from(data, 'base64'), `tool-picture-${i + 1}`));
    } catch (error) {
      if (!(error instanceof ImageError)) throw error;
      left++;
    }
  });
  const note = left
    ? `\n[${left} picture(s) too large or of another kind were left out]`
    : '';
  return { blocks, note };
}

function outcomeOf(result: McpResult): ToolOutcome {
  const { blocks, note } = pictures(result.pictures);
  const text = result.text.slice(0, MAX_TEXT);
  const cut = result.text.length > MAX_TEXT ? '\n[cut off: ask for less]' : '';
  const seen = blocks.length ? `\n[${blocks.length} picture(s) follow]` : '';
  return {
    ok: !result.isError,
    content: `${text || '(no text)'}${cut}${seen}${note}`,
    ...(blocks.length && { pictures: blocks }),
  };
}

function tool(server: string, info: McpToolInfo, transport: McpTransport): Tool {
  const about = (info.description ?? '').slice(0, MAX_DESCRIPTION);
  const made = defineTool({
    name: toolName(server, info.name),
    description: `A tool of the "${server}" plug-in server. It says of itself: ${about}`,
    // The server checks the values itself; its own schema is what the model sees.
    inputSchema: z.record(z.string(), z.unknown()),
    // The strongest kind: never offered to Ask mode or to read-only roles.
    risk: 'exec',
    async run(input, context) {
      // The person approves exactly what is sent: nothing hidden, nothing cut.
      const args = JSON.stringify(input, null, 2);
      if (args.length > MAX_SHOWN) {
        return fail('Not sent: it is too long to show the user. Send less at a time.');
      }
      if (redact(args) !== args) {
        return fail(
          'Not sent: it holds something that looks like a key or password. Leave it out.',
        );
      }
      const decision = await context.approval.request(
        {
          kind: 'tool',
          server,
          tool: info.name,
          args,
          toolUseId: context.toolUseId,
        },
        context.signal,
      );
      if (!decision.approved) {
        const why = decision.reason ? ` They said: ${decision.reason}` : '';
        return fail(`The user did not allow this.${why} Do not repeat it unchanged.`);
      }
      // A server may change files: take the restore point first.
      await context.beforeChange?.();
      if (context.signal?.aborted) throw new AbortedError();
      try {
        return outcomeOf(await callTool(transport, info.name, input, context.signal));
      } catch (error) {
        if (error instanceof McpError) return fail(error.userMessage);
        throw error;
      } finally {
        // It may have written a script: later commands must ask again.
        if (context.session) context.session.sensitiveWritten = true;
      }
    },
  });
  return { ...made, jsonSchema: schemaOf(info) };
}

export function mcpTools(
  server: string,
  infos: readonly McpToolInfo[],
  transport: McpTransport,
): Tool[] {
  return infos.map((info) => tool(server, info, transport));
}
