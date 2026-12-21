/**
 * Names that may go into a log or a bug report as they are. Anything else was made
 * up by a model or typed into a project file, so it could say anything.
 */
import { createToolRegistry } from '../tools';

const TOOLS = new Set([
  // Added by the chat only, so it is not in the registry.
  'get_problems',
  'project_overview',
  'find_symbol',
  'file_outline',
  ...createToolRegistry()
    .toolsFor('agent')
    .map((tool) => tool.name),
]);
const ROLES = new Set(['planner', 'architect', 'tester', 'developer', 'reviewer']);

export const toolName = (name: string) => (TOOLS.has(name) ? name : 'unknown');
export const roleName = (name: string) => (ROLES.has(name) ? name : 'custom');
/** An id Karigar made (26 letters and digits), or "T2" and the like. */
export const taskName = (id: string | undefined) =>
  id && /^([0-9A-Z]{26}|[A-Za-z]{0,4}[-_]?\d{1,3})$/.test(id) ? id : undefined;
