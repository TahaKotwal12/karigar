/**
 * The three ways to work. Ask reads, Act does the job alone, Pipeline runs the
 * verified team. This file only says which tools each mode may use and what
 * Workspace Trust allows; it never touches the editor.
 */
import type { ToolRegistry } from '../tools/registry';

export const MODES = ['ask', 'act', 'pipeline'] as const;
export type ChatMode = (typeof MODES)[number];

/** The short words the screen shows for each mode. */
export const MODE_INFO: Record<ChatMode, { label: string; summary: string }> = {
  ask: {
    label: 'Ask',
    summary: 'Answers questions about your code. Cannot change anything.',
  },
  act: {
    label: 'Act',
    summary: 'One agent that can edit files and run commands, with your approval.',
  },
  pipeline: {
    label: 'Pipeline',
    summary:
      'A team of agents plans, tests, builds and checks the work, then shows proof.',
  },
};

/** The role the single agent plays; the pipeline has its own roles. */
export function roleForMode(mode: ChatMode): 'ask' | 'agent' | undefined {
  if (mode === 'ask') return 'ask';
  if (mode === 'act') return 'agent';
  return undefined;
}

/** The tools the single agent is offered in this mode (the registry decides by role). */
export function toolNamesForMode(mode: ChatMode, registry: ToolRegistry): string[] {
  const role = roleForMode(mode);
  return role ? registry.toolsFor(role).map((tool) => tool.name) : [];
}

/** In a workspace you have not trusted, nothing may change files or run commands. */
export function allowedModes(trusted: boolean): ChatMode[] {
  return trusted ? [...MODES] : ['ask'];
}

/** The mode to really use: the wanted one, or Ask when the workspace is not trusted. */
export function resolveMode(
  wanted: ChatMode,
  trusted: boolean,
): { mode: ChatMode; downgraded: boolean } {
  if (allowedModes(trusted).includes(wanted)) return { mode: wanted, downgraded: false };
  return { mode: 'ask', downgraded: true };
}
