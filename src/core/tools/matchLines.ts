/**
 * Pattern matching with a time limit. A pattern written by a model can take
 * practically forever; node:vm can interrupt it, ordinary code cannot.
 */
import { createContext, Script } from 'node:vm';
import picomatch from 'picomatch';

export const TIME_LIMIT_MS = 1000;

/** Indexes of matching lines; undefined when the time limit was hit. */
export type Matcher = (
  lines: readonly string[],
  limit: number,
  timeMs?: number,
) => number[] | undefined;

// A function body: the context is reused, so nothing may stay declared in it.
const FIND = new Script(`
  (() => {
    const found = [];
    for (let i = 0; i < lines.length && found.length < limit; i++) {
      if (pattern.test(lines[i])) found.push(i);
    }
    return found;
  })();
`);

function literal(text: string): Matcher {
  return (lines, limit) => {
    const found: number[] = [];
    for (let i = 0; i < lines.length && found.length < limit; i++) {
      if (lines[i]?.includes(text)) found.push(i);
    }
    return found;
  };
}

function expression(pattern: RegExp): Matcher {
  const sandbox = createContext({ lines: [], limit: 0, pattern });
  return (lines, limit, timeMs = TIME_LIMIT_MS) => {
    Object.assign(sandbox, { lines, limit });
    const timeout = Math.max(1, Math.min(TIME_LIMIT_MS, Math.floor(timeMs)));
    try {
      return [...(FIND.runInContext(sandbox, { timeout }) as number[])];
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') return undefined;
      throw error;
    }
  };
}

/** undefined when `pattern` is not a valid regular expression. */
export function matcher(pattern: string, regex: boolean): Matcher | undefined {
  if (!regex) return literal(pattern);
  try {
    return expression(new RegExp(pattern));
  } catch {
    return undefined;
  }
}

/** Does a file pass the glob? undefined when finding out takes too long. */
export function fileFilter(glob: string): (path: string) => boolean | undefined {
  const find = expression(picomatch.makeRe(glob, { dot: true }));
  const byName = !glob.includes('/');
  return (path) => {
    const found = find([byName ? path.replace(/^.*\//, '') : path], 1);
    return found && found.length > 0;
  };
}
