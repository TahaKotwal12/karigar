/** The errors and warnings the editor shows: the "Problems" panel. */
import * as z from 'zod';
import type { Problem, ProblemsPort } from '../ports';
import { readable } from './readable';
import { defineTool, ok, type Tool } from './types';

const MAX_PROBLEMS = 100;
const MAX_MESSAGE = 500;

const NONE =
  'VS Code reports no errors or warnings. It only knows about files it has checked, ' +
  "often just the open ones; run the project's tests or build to be sure.";

const describe = (p: Problem & { relative: string }) => {
  const message = p.message.replace(/\s+/g, ' ').slice(0, MAX_MESSAGE);
  const source = p.source ? ` (${p.source})` : '';
  return `${p.relative}:${p.line}:${p.column} ${p.severity}: ${message}${source}`;
};

export function problemsTool(problems: ProblemsPort): Tool {
  return defineTool({
    name: 'get_problems',
    description:
      "The errors and warnings VS Code shows in its Problems panel. Call it when asked to fix errors, and after you change code. Files that are not open may be missing, so it does not replace running the project's tests.",
    risk: 'read',
    inputSchema: z.strictObject({
      path: z.string().min(1).optional().describe('Only this file or folder'),
    }),
    async run({ path }, context) {
      const only = path?.replace(/\\/g, '/').replace(/^\.\/|\/+$/g, '');
      const all = await readable(context, await problems.list(context.signal));
      // Windows does not mind the case of a file name.
      const fold = (name: string) =>
        context.platform === 'win32' ? name.toLowerCase() : name;
      const under = (name: string) =>
        !only ||
        only === '.' ||
        fold(name) === fold(only) ||
        fold(name).startsWith(`${fold(only)}/`);
      const wanted = all
        .filter((p) => under(p.relative))
        .sort((a, b) => Number(a.severity !== 'error') - Number(b.severity !== 'error'));
      const lines = wanted.slice(0, MAX_PROBLEMS).map(describe);
      if (wanted.length > MAX_PROBLEMS) {
        lines.push(`[only the first ${MAX_PROBLEMS} of ${wanted.length} are shown]`);
      }
      if (!lines.length && all.length) {
        return ok(
          `Nothing is reported under "${only}", but there are ${all.length} elsewhere. Call again without a path to see them.`,
        );
      }
      return ok(lines.join('\n') || NONE);
    },
  });
}
