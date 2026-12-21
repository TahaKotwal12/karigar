/**
 * Finding the way in a big project: where a name is defined and used, what a file
 * holds, and what the folders are. They use the editor's own code engine, so
 * nothing is built or uploaded, and fall back to plain text when it knows nothing.
 */
import * as z from 'zod';
import type { CodeIndexPort, CodeSymbol, Place } from '../ports';
import { isBinary, openPath, splitLines } from './access';
import { readable, readableLine } from './readable';
import { searchFilesTool } from './searchFiles';
import { overview, OVERVIEW_LIMIT } from './overview';
import { defineTool, fail, ok, type Tool, type ToolContext } from './types';

const MAX_SYMBOLS = 40;
const MAX_USES = 100;
const MAX_OUTLINE = 400;
const MAX_FILE = 2 * 1024 * 1024;

/** A name as it is written in code; nothing that means something in a pattern. */
const NAME = /^[\p{L}_$][\p{L}\p{N}_$]{0,199}$/u;

/** Lines that start a function, class or the like in common languages. */
const DEFINES =
  'function|class|def|interface|enum|struct|trait|func|fn|type|record|module|namespace|procedure';
const OUTLINE = new RegExp(
  `^\\s*(?:[\\w<>\\[\\],]+\\s+){0,4}(?:(?:${DEFINES})\\b|(?:public|private|protected|static)\\b[^=;]*\\()`,
  'i',
);

async function findSymbol(
  index: CodeIndexPort,
  context: ToolContext,
  name: string,
  uses: boolean,
) {
  const exact = (s: CodeSymbol) => (s.name === name ? 0 : 1);
  const mayLoad = async (path: string) =>
    (await readable(context, [{ path, line: 1 }])).length > 0;
  const all = await index.symbols(name, mayLoad, context.signal);
  const found = (await readable(context, all)).sort((a, b) => exact(a) - exact(b));
  if (!found.length) {
    // Not \b: it finds no boundary before a name that starts with "$".
    const exactly = name.replace(/\$/g, '\\$');
    const pattern = `\\b(${DEFINES})\\s+${exactly}(?![\\w$])|(^|[^\\w$])${exactly}\\s*[(=:]`;
    const search = await searchFilesTool.run({ pattern, regex: true }, context);
    return ok(
      `VS Code's code engine knows no "${name}" (a language extension may be missing, or it is still reading the project). This is a text search instead:\n${search.content}`,
    );
  }
  const lines: string[] = [];
  for (const s of found.slice(0, MAX_SYMBOLS)) {
    const text = await readableLine(context, s.relative, s.line);
    lines.push(`${s.relative}:${s.line} ${s.kind} ${s.name} | ${text}`);
  }
  if (found.length > MAX_SYMBOLS) {
    lines.push(`[only the first ${MAX_SYMBOLS} of ${found.length} are shown]`);
  }
  if (uses) lines.push(...(await usesSection(index, context, name, found)));
  return ok(lines.join('\n'));
}

type Found = CodeSymbol & { relative: string };

/** Uses of one definition only, and only one that has exactly the asked name. */
async function usesSection(
  index: CodeIndexPort,
  context: ToolContext,
  name: string,
  found: Found[],
) {
  const exact = found.filter((s) => s.name === name);
  const [first] = exact;
  if (!first) {
    return [`No definition is named exactly "${name}", so no uses are listed.`];
  }
  const where = `${first.relative}:${first.line}`;
  const others =
    exact.length > 1 ? `; ${exact.length - 1} more definitions share the name` : '';
  return [
    `Used in (the one at ${where}${others}):`,
    ...(await usesOf(index, context, first)),
  ];
}

async function usesOf(index: CodeIndexPort, context: ToolContext, s: CodeSymbol) {
  const places: Place[] | undefined = await index.references(s, context.signal);
  if (!places) {
    return ['(VS Code did not answer in time, maybe still indexing; use search_files)'];
  }
  const found = await readable(context, places);
  const lines: string[] = [];
  for (const p of found.slice(0, MAX_USES)) {
    lines.push(
      `${p.relative}:${p.line} | ${await readableLine(context, p.relative, p.line)}`,
    );
  }
  if (found.length > MAX_USES) {
    lines.push(`[only the first ${MAX_USES} of ${found.length} are shown]`);
  }
  return lines.length ? lines : ['(VS Code found no uses; try search_files)'];
}

const BODIES = new Set(['function', 'method', 'constructor', 'callback']);
const NAMED = new Set([
  'function',
  'method',
  'constructor',
  'class',
  'interface',
  'struct',
  'enum',
]);

/**
 * Leaves out the small locals of functions, which bury the names that matter, and
 * unnamed callbacks. A local over several lines stays: it is often a function.
 */
export function withoutLocals(found: CodeSymbol[]) {
  const bodies: number[] = []; // depths of the functions around this one
  return found.filter((s) => {
    while (bodies.length && bodies.at(-1)! >= s.depth) bodies.pop();
    const small = (s.endLine ?? s.line) === s.line;
    const local = bodies.length > 0 && small && !NAMED.has(s.kind);
    if (BODIES.has(s.kind)) bodies.push(s.depth);
    return !local && s.kind !== 'callback';
  });
}

async function outline(index: CodeIndexPort, context: ToolContext, path: string) {
  const target = await openPath(context, path);
  if (typeof target === 'string') return fail(target);
  const [mine] = await readable(context, [{ path: target.absolute, line: 1 }]);
  if (!mine) return fail(`"${path}" may hold secrets. Read it with read_file.`);
  if (target.info.type !== 'file') {
    return fail(`"${path}" is a folder. Use project_overview or list_files.`);
  }
  const found = (await index.fileSymbols(target.absolute, context.signal)) ?? [];
  let lines = withoutLocals(found).map(
    (s) => `${s.line}: ${'  '.repeat(Math.min(s.depth, 6))}${s.kind} ${s.name}`,
  );
  if (!lines.length) {
    if (target.info.size > MAX_FILE) return fail(`"${path}" is too large to outline.`);
    const data = await context.fs.readFile(target.absolute);
    if (isBinary(data)) return fail(`"${path}" is not a text file.`);
    lines = splitLines(data).flatMap((text, i) =>
      OUTLINE.test(text.slice(0, 500)) ? [`${i + 1}: ${text.slice(0, 160)}`] : [],
    );
  }
  if (lines.length > MAX_OUTLINE) {
    lines = [...lines.slice(0, MAX_OUTLINE), '[cut off: search this file instead]'];
  }
  if (!lines.length) return ok('Nothing that looks like a definition. Read the file.');
  lines.push('(Names only. Read those lines before saying what any of them does.)');
  return ok(lines.join('\n'));
}

export function codeTools(index: CodeIndexPort): Tool[] {
  return [
    defineTool({
      name: 'project_overview',
      description:
        'The shape of the project: folders with file counts, kinds of file and key files. Call it first when you do not know the project; give a folder to look inside it.',
      risk: 'read',
      inputSchema: z.strictObject({
        path: z.string().min(1).optional().describe('Folder to look inside'),
      }),
      async run({ path }, context) {
        const files = await index.files(OVERVIEW_LIMIT, context.signal);
        return ok(await overview(context, files, path));
      },
    }),
    defineTool({
      name: 'find_symbol',
      description:
        'Where a function, class or variable is defined, and with "uses" where it is used. Much faster and more exact than search_files in a big project.',
      risk: 'read',
      inputSchema: z.strictObject({
        name: z.string().regex(NAME).describe('The exact name, such as settleTrade'),
        uses: z.boolean().optional().describe('Also list where it is used'),
      }),
      run: ({ name, uses = false }, context) => findSymbol(index, context, name, uses),
    }),
    defineTool({
      name: 'file_outline',
      description:
        'The classes and functions of one file with their line numbers, without its contents, so it does not tell what they do. Use it before reading a large file, then read only the lines you need.',
      risk: 'read',
      inputSchema: z.strictObject({
        path: z.string().min(1).describe('File relative to the workspace'),
      }),
      run: ({ path }, context) => outline(index, context, path),
    }),
  ];
}
