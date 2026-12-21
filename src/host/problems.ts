/** Reads the editor's Problems panel. */
import * as vscode from 'vscode';
import type { Problem, ProblemsPort } from '../core/ports';

/** Language servers report a moment after a file changes. */
const QUIET_MS = 500;
const MOST_MS = 3000;

function settled(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    let quiet = setTimeout(done, QUIET_MS);
    const most = setTimeout(done, MOST_MS);
    const listener = vscode.languages.onDidChangeDiagnostics(() => {
      clearTimeout(quiet);
      quiet = setTimeout(done, QUIET_MS);
    });
    signal?.addEventListener('abort', done, { once: true });
    function done() {
      clearTimeout(quiet);
      clearTimeout(most);
      listener.dispose();
      signal?.removeEventListener('abort', done);
      resolve();
    }
  });
}

/** Errors and warnings only: hints and notes are not problems. */
export function toProblem(path: string, found: vscode.Diagnostic): Problem | undefined {
  const { Error: error, Warning: warning } = vscode.DiagnosticSeverity;
  if (found.severity !== error && found.severity !== warning) return undefined;
  return {
    path,
    line: found.range.start.line + 1,
    column: found.range.start.character + 1,
    severity: found.severity === error ? 'error' : 'warning',
    message: found.message,
    source: found.source?.replace(/\s+/g, ' ').slice(0, 60),
  };
}

export const editorProblems: ProblemsPort = {
  async list(signal) {
    await settled(signal);
    return vscode.languages
      .getDiagnostics()
      .filter(([uri]) => uri.scheme === 'file')
      .flatMap(([uri, found]) => found.map((d) => toProblem(uri.fsPath, d)))
      .filter((p) => p !== undefined);
  },
};
