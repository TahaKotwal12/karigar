/**
 * The plug-in servers of this window: connected when first needed, shared by
 * every chat, and started again when their settings or key change.
 */
import { AbortedError, KarigarError, McpError } from '../core/errors';
import { hello, listTools, type McpTransport } from '../core/mcp/client';
import { readServers, secretName, type McpServer } from '../core/mcp/config';
import { httpTransport } from '../core/mcp/http';
import { mcpTools } from '../core/mcp/tools';
import type { SecretsPort, SettingsPort } from '../core/ports';
import { commandEnv } from '../core/tools/commandEnv';
import type { ToolRegistry } from '../core/tools/registry';
import type { Tool } from '../core/tools/types';
import type { AgentEvent } from '../core/types';
import { processTransport } from './mcpProcess';

const MAX_TOOLS = 60;
/** The first start of a downloaded program can be slow. */
const CONNECT_MS = 90_000;

export interface McpHubDeps {
  settings: SettingsPort;
  secrets: SecretsPort;
  /** Programs start here, never inside the project. */
  storage: string;
  trusted?(): boolean;
  log?(error: unknown): void;
  /** Only tests set this. */
  open?(server: McpServer, key: string | undefined): McpTransport;
}

export type McpHub = ReturnType<typeof createMcpHub>;

interface Connection {
  signature: string;
  transport: McpTransport;
  tools: Promise<Tool[]>;
}

export function createMcpHub(deps: McpHubDeps) {
  const connections = new Map<string, Connection>();

  function openTransport(server: McpServer, key: string | undefined): McpTransport {
    if (deps.open) return deps.open(server, key);
    if (server.url !== undefined) {
      const authorization = key && (server.auth === 'raw' ? key : `Bearer ${key}`);
      return httpTransport({ url: server.url, authorization, secret: key });
    }
    const { env } = commandEnv(process.env);
    if (key && server.keyEnv) env[server.keyEnv] = key;
    return processTransport({
      command: server.command ?? '',
      args: server.args,
      cwd: deps.storage,
      env,
      secret: key,
    });
  }

  function drop(name: string): void {
    connections.get(name)?.transport.close();
    connections.delete(name);
  }

  async function greet(server: McpServer, transport: McpTransport): Promise<Tool[]> {
    const limit = AbortSignal.timeout(CONNECT_MS);
    try {
      await hello(transport, limit);
      const infos = await listTools(transport, limit);
      return mcpTools(server.name, infos, transport);
    } catch (error) {
      if (error instanceof AbortedError) throw new McpError('connect');
      throw error;
    }
  }

  async function connect(server: McpServer): Promise<Tool[]> {
    const key = await deps.secrets.get(secretName(server.name));
    const signature = JSON.stringify([server, key]);
    const made = connections.get(server.name);
    if (made?.signature === signature && (made.transport.alive?.() ?? true)) {
      return made.tools;
    }
    drop(server.name);
    const transport = openTransport(server, key);
    const tools = greet(server, transport);
    connections.set(server.name, { signature, transport, tools });
    try {
      return await tools;
    } catch (error) {
      drop(server.name);
      throw error;
    }
  }

  return {
    /** The tools of every server that is on. A server that fails becomes a warning. */
    async tools(): Promise<{ tools: Tool[]; warnings: string[] }> {
      const warnings: string[] = [];
      // Servers run programs and get project text: not in a folder you do not trust.
      if (deps.trusted && !deps.trusted()) return { tools: [], warnings };
      const { servers, bad } = readServers(deps.settings.get('mcpServers'));
      if (bad) {
        warnings.push(
          `${bad} plug-in server(s) in the setting "karigar.mcpServers" are not valid and were skipped. Check them or add them again.`,
        );
      }
      const on = servers.filter((server) => server.enabled);
      const wanted = new Set(on.map((server) => server.name));
      [...connections.keys()].filter((name) => !wanted.has(name)).forEach(drop);

      const results = await Promise.allSettled(on.map(connect));
      const all: Tool[] = [];
      const names = new Set<string>();
      results.forEach((result, i) => {
        const server = on[i]!.name;
        if (result.status === 'rejected') {
          deps.log?.(result.reason);
          const why =
            result.reason instanceof KarigarError
              ? result.reason.userMessage
              : 'It could not be started. Check its settings.';
          warnings.push(`Plug-in server "${server}" is not available. ${why}`);
          return;
        }
        for (const tool of result.value) {
          // Two long names can be cut to the same one.
          if (names.has(tool.name)) continue;
          names.add(tool.name);
          all.push(tool);
        }
      });
      if (all.length > MAX_TOOLS) {
        warnings.push(
          `Only the first ${MAX_TOOLS} plug-in tools are used. Turn off a server you do not need.`,
        );
      }
      return { tools: all.slice(0, MAX_TOOLS), warnings };
    },
    /**
     * Connects to one server, on or off, and names its tools. On the side: the
     * chats already using it are left alone.
     */
    async check(server: McpServer): Promise<string[]> {
      const key = await deps.secrets.get(secretName(server.name));
      const transport = openTransport(server, key);
      try {
        return (await greet(server, transport)).map((tool) => tool.name);
      } finally {
        transport.close();
      }
    },
    /** Cuts a server off at once, in every chat, after it was changed or removed. */
    forget: drop,
    dispose(): void {
      [...connections.keys()].forEach(drop);
    },
  };
}

/**
 * Adds the servers' tools to one chat, once. Only an Act message calls it: Ask
 * may not use them, so it must not start any server.
 */
export function plugIns(
  hub: Pick<McpHub, 'tools'> | undefined,
  onEvent: (event: AgentEvent) => void,
) {
  let done = false;
  return async (registry: ToolRegistry): Promise<void> => {
    if (!hub || done) return;
    const { tools, warnings } = await hub.tools();
    // A second message may have got here while the first was still connecting.
    if (done) return;
    done = true;
    tools.forEach((tool) => registry.register(tool));
    warnings.forEach((message) => onEvent({ type: 'warning', message }));
  };
}
