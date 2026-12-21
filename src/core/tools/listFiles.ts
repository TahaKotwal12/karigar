import * as z from 'zod';
import { openPath, plural } from './access';
import { defineTool, fail, ok } from './types';
import { printable, walk, type Found } from './walk';

const MAX_ENTRIES = 500;
const DEFAULT_DEPTH = 10;

function label({ relative, type, isSymlink }: Found): string {
  if (isSymlink) return `${printable(relative)} (link)`;
  return type === 'directory' ? `${printable(relative)}/` : printable(relative);
}

export const listFilesTool = defineTool({
  name: 'list_files',
  description:
    'List files and folders (folders end with "/"). Ignored files are left out. At most 500 entries.',
  risk: 'read',
  inputSchema: z.strictObject({
    path: z.string().min(1).optional().describe('Folder relative to the workspace'),
    recursive: z.boolean().optional().describe('Also list what is inside subfolders'),
    depth: z.int().min(1).max(20).optional().describe('Levels to show when recursive'),
  }),
  async run({ path = '.', recursive = false, depth = DEFAULT_DEPTH }, context) {
    const target = await openPath(context, path);
    if (typeof target === 'string') return fail(target);
    if (target.info.type !== 'directory') {
      return fail(`"${path}" is a file. Use read_file to see it.`);
    }
    const lines: string[] = [];
    let shut = 0;
    const levels = recursive ? depth : 1;
    for await (const entry of walk(context, target, levels, () => void shut++)) {
      if (lines.length === MAX_ENTRIES) {
        lines.push(
          '[truncated: only the first 500 entries. List a subfolder to see more.]',
        );
        break;
      }
      lines.push(label(entry));
    }
    if (shut) lines.push(`[${plural(shut, 'folder')} could not be opened.]`);
    return ok(
      lines.join('\n') || '(the folder is empty, or everything in it is ignored)',
    );
  },
});
