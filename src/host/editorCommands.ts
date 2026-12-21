/** Right-click in the editor: "Ask Karigar About This" and "Fix with Karigar". */
import * as vscode from 'vscode';
import { askAbout, fixThis, type Picked } from '../core/editorRequest';
import type { FileSystemPort } from '../core/ports';
import { confine } from '../core/safety/confinement';
import { loadIgnore, needsApprovalToRead } from '../core/safety/ignore';
import { guarded } from './guarded';
import { toProblem } from './problems';

export interface EditorDeps {
  fs: FileSystemPort;
  root(): string | undefined;
  platform?: NodeJS.Platform;
  chat: {
    readonly running: boolean;
    /** Puts text in the message box. */
    compose(text: string): void;
    /** Sends a request in Act mode; false if Act is not allowed here. */
    ask(text: string): boolean;
  };
  /** Brings the chat into view. */
  show(): PromiseLike<unknown>;
}

const say = (text: string) =>
  void vscode.window.showInformationMessage(`Karigar: ${text}`);

/** The highlighted lines (or the cursor's line), if Karigar may read that file. */
async function picked(deps: EditorDeps) {
  const editor = vscode.window.activeTextEditor;
  const root = deps.root();
  if (!editor || editor.document.uri.scheme !== 'file' || !root) {
    say('Open a file of your project folder first.');
    return undefined;
  }
  const { document, selection } = editor;
  let path: string;
  try {
    const { fs, platform } = deps;
    const found = await confine(fs, root, document.uri.fsPath, { platform });
    const ignore = await loadIgnore(fs, root);
    // The same rule as for the model: ignored and secret files stay out.
    const hidden = [found.requested, found.relative].some(
      (name) => ignore.isIgnored(name, false) || needsApprovalToRead(name),
    );
    if (hidden) {
      say('That file is ignored or may hold secrets, so it was not sent. Pick another.');
      return undefined;
    }
    path = found.relative;
  } catch {
    say('That file is outside your project folder. Open the folder it belongs to.');
    return undefined;
  }
  const first = selection.start.line;
  // A selection ending at the start of a line does not include that line.
  const trailing = selection.end.line > first && selection.end.character === 0;
  const last = selection.end.line - (trailing ? 1 : 0);
  const range = new vscode.Range(first, 0, last, document.lineAt(last).text.length);
  const code: Picked = {
    path,
    startLine: first + 1,
    endLine: last + 1,
    language: document.languageId,
    text: document.getText(range),
  };
  return { code, document };
}

export function editorCommands(deps: EditorDeps) {
  return {
    ask: () =>
      guarded(async () => {
        const found = await picked(deps);
        if (!found) return;
        await deps.show();
        deps.chat.compose(askAbout(found.code));
      }),
    fix: () =>
      guarded(async () => {
        const found = await picked(deps);
        if (!found) return;
        const { code, document } = found;
        // Karigar reads and changes the file on disk, not what is only on screen.
        if (document.isDirty) {
          say('Save the file first (Ctrl+S), then try again.');
          return;
        }
        const uri = document.uri.toString();
        const problems = vscode.languages
          .getDiagnostics()
          .filter(([at]) => at.toString() === uri)
          .flatMap(([, list]) => list)
          // Any that touches the lines, also one that starts above them.
          .filter(
            ({ range }) =>
              range.start.line < code.endLine && range.end.line >= code.startLine - 1,
          )
          .map((d) => toProblem(code.path, d))
          .filter((p) => p !== undefined);
        const text = fixThis(code, problems);
        await deps.show();
        // Busy or not trusted: leave it in the box, to be sent later.
        if (deps.chat.running || !deps.chat.ask(text)) deps.chat.compose(text);
      }),
  };
}
