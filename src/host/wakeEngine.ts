/**
 * A language engine reads a project only once one of its files is loaded. This
 * loads one of each kind in the background, without showing it.
 */
import * as vscode from 'vscode';

/** Per language, the likeliest place of its real source first. */
const SOURCES = [
  ['src/**/*.{ts,tsx}', '**/src/**/*.{ts,tsx}', '**/*.{ts,tsx}', '**/*.{js,jsx,mjs,cjs}'],
  ['**/*.java'],
  ['**/*.{cpp,cc,cxx,c}'],
  ['**/*.py'],
  ['**/*.cs'],
  ['**/*.go'],
  ['**/*.rs'],
  ['**/*.kt'],
  ['**/*.php'],
  ['**/*.rb'],
  ['**/*.swift'],
];
/** Enough to get past a few ignored or unreadable files. */
const CANDIDATES = 20;
const WAKE_MS = 5000;
/** A language the project lacks is not searched for again this soon. */
const EMPTY_FOR_MS = 5 * 60_000;

/** Whether Karigar may touch a file at all (ignore rules, secrets). */
export type MayLoad = (path: string) => Promise<boolean>;

const isLoaded = (uri: vscode.Uri) =>
  vscode.workspace.textDocuments.some((document) => document.uri.fsPath === uri.fsPath);

export function createWaker() {
  const empty = new Map<string, number>();

  async function load(
    patterns: string[],
    exclude: string,
    mayLoad: MayLoad,
    token: vscode.CancellationToken,
  ): Promise<boolean> {
    // The first folder only, like everything else Karigar does.
    const root = vscode.workspace.workspaceFolders?.[0];
    if (!root) return false;
    for (const pattern of patterns) {
      const key = `${root.uri.fsPath}|${pattern}`;
      if (Date.now() - (empty.get(key) ?? -Infinity) < EMPTY_FOR_MS) continue;
      const found = await vscode.workspace.findFiles(
        new vscode.RelativePattern(root, pattern),
        exclude,
        CANDIDATES,
        token,
      );
      if (token.isCancellationRequested) return false;
      if (!found.length) empty.set(key, Date.now());
      for (const uri of found) {
        if (!(await mayLoad(uri.fsPath))) continue;
        if (token.isCancellationRequested || isLoaded(uri)) return false;
        try {
          await vscode.workspace.openTextDocument(uri);
          return true;
        } catch {
          // Not text after all (a ".ts" video, say): try the next one.
        }
      }
    }
    return false;
  }

  /** True when something was loaded that was not before. */
  return async function wake(
    exclude: string,
    mayLoad: MayLoad,
    signal?: AbortSignal,
  ): Promise<boolean> {
    if (signal?.aborted) return false;
    const cancel = new vscode.CancellationTokenSource();
    let woke = false;
    let stop = () => {};
    const stopped = new Promise<void>((resolve) => {
      stop = () => {
        cancel.cancel();
        resolve();
      };
    });
    const timer = setTimeout(stop, WAKE_MS);
    signal?.addEventListener('abort', stop, { once: true });
    try {
      const all = SOURCES.map(async (patterns) => {
        if (await load(patterns, exclude, mayLoad, cancel.token)) woke = true;
      });
      // One language that fails must not stop the others, or the search.
      await Promise.race([Promise.allSettled(all), stopped]);
      return woke;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      cancel.dispose();
    }
  };
}
