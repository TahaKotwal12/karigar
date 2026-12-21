/**
 * The ready-made entries of "Add MCP Server". Addresses and program names come
 * from each service's own documentation; they can change, and the custom entries
 * always work.
 */
import type { McpServer } from './config';

export interface McpPreset {
  id: string;
  label: string;
  /** What it is for and what it costs, shown in the list. */
  detail: string;
  /** Fixed parts of the saved server. Without "url" or "command", it is asked for. */
  server: Partial<McpServer> & { name: string };
  ask?: 'address' | 'program';
  /** Ask whether the key goes in as "Bearer <key>" or as it is. */
  askKeyStyle?: boolean;
  key?: { prompt: string; required: boolean };
}

export const MCP_PRESETS: readonly McpPreset[] = [
  {
    id: 'figma-desktop',
    label: 'Figma (desktop app)',
    detail:
      'Reads the design open in Figma. No key. Needs the Figma desktop app with its MCP server on, and a paid or Education seat.',
    server: { name: 'figma', url: 'http://127.0.0.1:3845/mcp' },
  },
  {
    id: 'figma-token',
    label: 'Figma (with a token)',
    detail:
      'Reads a design from its link. Community tool "figma-developer-mcp". Free token; free seats get only a few reads a month.',
    server: {
      name: 'figma',
      command: 'npx',
      args: ['-y', 'figma-developer-mcp', '--stdio'],
      keyEnv: 'FIGMA_API_KEY',
    },
    key: { prompt: 'Figma personal access token', required: true },
  },
  {
    id: 'context7',
    label: 'Context7 (up-to-date library docs)',
    detail: 'Looks up how to use a library. Works without a key; a free key allows more.',
    server: { name: 'context7', url: 'https://mcp.context7.com/mcp' },
    key: { prompt: 'Context7 API key (leave empty to use none)', required: false },
  },
  {
    id: 'github',
    label: 'GitHub',
    detail:
      'Issues, pull requests and code. Needs a GitHub access token; your plan may limit it.',
    server: { name: 'github', url: 'https://api.githubcopilot.com/mcp/' },
    key: { prompt: 'GitHub personal access token', required: true },
  },
  {
    id: 'playwright',
    label: 'Playwright (drive a browser)',
    detail: 'Opens pages and clicks them. Free, from Microsoft. No key.',
    server: {
      name: 'playwright',
      command: 'npx',
      args: ['-y', '@playwright/mcp@latest'],
    },
  },
  {
    id: 'semgrep',
    label: 'Semgrep (security scan, experimental)',
    detail: 'Sends the code you scan to Semgrep. No key. Semgrep calls it experimental.',
    server: { name: 'semgrep', url: 'https://mcp.semgrep.ai/mcp' },
  },
  {
    id: 'checkmarx',
    label: 'Checkmarx One (security, paid)',
    detail:
      'Needs a Checkmarx One account. Paste the MCP address and API key from your Checkmarx documentation.',
    server: { name: 'checkmarx' },
    ask: 'address',
    askKeyStyle: true,
    key: { prompt: 'Checkmarx API key', required: true },
  },
  {
    id: 'custom-address',
    label: 'Custom: a server address',
    detail: 'Any MCP server with a web address.',
    server: { name: 'custom' },
    ask: 'address',
    askKeyStyle: true,
    key: { prompt: 'Its key (leave empty if it needs none)', required: false },
  },
  {
    id: 'custom-program',
    label: 'Custom: a program on this computer',
    detail: 'Any MCP server you start with a command, such as "npx -y some-server".',
    server: { name: 'custom' },
    ask: 'program',
  },
];

/** Splits a typed command into words; double quotes keep spaces together. */
export function splitCommand(line: string): string[] {
  return [...line.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]!);
}
