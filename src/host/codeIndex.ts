/** The editor's own code engine: whatever the installed language extensions know. */
import * as vscode from 'vscode';
import type { CodeIndexPort, CodeSymbol, Place } from '../core/ports';
import { createWaker, type MayLoad } from './wakeEngine';

/** A language server still loading a big project must not hang the chat. */
const WAIT_MS = 15_000;
const MAX_RESULTS = 2000;
/** A woken engine needs a moment to read the project. */
const RETRY_MS = [500, 1500, 4000];
const wake = createWaker();
// What the built-in ignore list drops anyway must not use up the file limit.
// Not out or target: in many projects those folders hold real source.
const NEVER = '**/{node_modules,.git,dist,build,.venv,__pycache__}/**';

/** Undefined when it gave no answer in time. */
async function ask<T>(
  command: string,
  args: unknown[],
  signal?: AbortSignal,
): Promise<T[] | undefined> {
  if (signal?.aborted) return undefined;
  let timer: NodeJS.Timeout | undefined;
  let stop = () => {};
  const late = Symbol('late');
  const gaveUp = new Promise<typeof late>((resolve) => {
    stop = () => resolve(late);
    timer = setTimeout(stop, WAIT_MS);
    signal?.addEventListener('abort', stop, { once: true });
  });
  try {
    const found = await Promise.race([
      vscode.commands.executeCommand<T[] | undefined>(command, ...args),
      gaveUp,
    ]);
    if (found === late) return undefined;
    return found?.slice(0, MAX_RESULTS) ?? [];
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

const kindName = (kind: vscode.SymbolKind) =>
  (vscode.SymbolKind[kind] ?? 'symbol').toLowerCase();

const symbolAt = (
  name: string,
  kind: vscode.SymbolKind,
  uri: vscode.Uri,
  at: vscode.Position,
  depth = 0,
  end?: vscode.Position,
): CodeSymbol => ({
  // Some engines add "()" or a signature to the name.
  name: name.replace(/\(.*$/, ''),
  kind: kindName(kind),
  path: uri.fsPath,
  line: at.line + 1,
  column: at.character + 1,
  depth,
  ...(end && { endLine: end.line + 1 }),
});

type Outline = vscode.DocumentSymbol | vscode.SymbolInformation;

function flatten(uri: vscode.Uri, found: readonly Outline[], depth = 0): CodeSymbol[] {
  return found.flatMap((s) => {
    if (!('selectionRange' in s)) {
      return [symbolAt(s.name, s.kind, uri, s.location.range.start, depth)];
    }
    const at = s.selectionRange.start;
    const own = symbolAt(s.name, s.kind, uri, at, depth, s.range.end);
    // "a.every() callback" is no name anyone looks for; what is inside may be.
    if (s.name.endsWith(' callback')) own.kind = 'callback';
    return [own, ...flatten(uri, s.children, depth + 1)];
  });
}

function pause(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

/** An answer without the name may only mean that its language is not loaded yet. */
async function workspaceSymbols(query: string, mayLoad: MayLoad, signal?: AbortSignal) {
  const search = () =>
    ask<vscode.SymbolInformation>(
      'vscode.executeWorkspaceSymbolProvider',
      [query],
      signal,
    );
  const has = (found: vscode.SymbolInformation[]) =>
    found.some((s) => s.name.replace(/\(.*$/, '') === query);
  let found = await search();
  // No answer at all is a busy engine, not a sleeping one.
  if (!found || has(found) || !(await wake(NEVER, mayLoad, signal))) return found ?? [];
  for (const ms of RETRY_MS) {
    await pause(ms, signal);
    if (signal?.aborted) break;
    found = (await search()) ?? found;
    if (has(found)) break;
  }
  return found;
}

/** The definition's name may start a little after the reported place. */
async function nameStart(symbol: CodeSymbol, uri: vscode.Uri): Promise<vscode.Position> {
  const document = await vscode.workspace.openTextDocument(uri);
  const line = Math.min(symbol.line - 1, document.lineCount - 1);
  const at = document.lineAt(line).text.indexOf(symbol.name, symbol.column - 1);
  return new vscode.Position(line, at < 0 ? symbol.column - 1 : at);
}

export const editorCodeIndex: CodeIndexPort = {
  async symbols(query, mayLoad, signal) {
    const found = await workspaceSymbols(query, mayLoad, signal);
    return found
      .filter((s) => s.location.uri.scheme === 'file')
      .map((s) => symbolAt(s.name, s.kind, s.location.uri, s.location.range.start));
  },

  async fileSymbols(path, signal) {
    const uri = vscode.Uri.file(path);
    try {
      await vscode.workspace.openTextDocument(uri);
    } catch {
      return [];
    }
    const found = await ask<Outline>(
      'vscode.executeDocumentSymbolProvider',
      [uri],
      signal,
    );
    return found && flatten(uri, found);
  },

  unsaved(path) {
    // The editor spells a Windows drive letter in lower case.
    const file = vscode.Uri.file(path).fsPath;
    return vscode.workspace.textDocuments.some(
      (document) => document.uri.fsPath === file && document.isDirty,
    );
  },

  async references(symbol, signal) {
    const uri = vscode.Uri.file(symbol.path);
    let at: vscode.Position;
    try {
      at = await nameStart(symbol, uri);
    } catch {
      return [];
    }
    const found = await ask<vscode.Location>(
      'vscode.executeReferenceProvider',
      [uri, at],
      signal,
    );
    return found
      ?.filter((l) => l.uri.scheme === 'file')
      .map((l): Place => ({ path: l.uri.fsPath, line: l.range.start.line + 1 }));
  },

  async files(limit, signal) {
    const cancel = new vscode.CancellationTokenSource();
    const stop = () => cancel.cancel();
    signal?.addEventListener('abort', stop, { once: true });
    try {
      const found = await vscode.workspace.findFiles('**/*', NEVER, limit, cancel.token);
      const root = vscode.workspace.workspaceFolders?.[0];
      if (!root) return [];
      return found
        .filter((uri) => vscode.workspace.getWorkspaceFolder(uri)?.index === root.index)
        .map((uri) => vscode.workspace.asRelativePath(uri, false));
    } finally {
      signal?.removeEventListener('abort', stop);
      cancel.dispose();
    }
  },
};
