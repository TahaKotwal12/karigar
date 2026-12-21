/**
 * Serves the two sides of a proposed change as read-only virtual documents, so
 * the editor's own diff can show them without anything being written to disk.
 */
import * as vscode from 'vscode';
import type { DiffViewerPort } from '../core/ports';

export const DIFF_SCHEME = 'karigar-diff';

export class DiffDocuments implements vscode.TextDocumentContentProvider, DiffViewerPort {
  private readonly texts = new Map<string, { id: string; text: string }>();

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.texts.get(uri.toString())?.text ?? '';
  }

  private uri(id: string, side: 'before' | 'after', path: string): vscode.Uri {
    // The file's own name at the end gives the right colours and language.
    return vscode.Uri.from({ scheme: DIFF_SCHEME, path: `/${id}/${side}/${path}` });
  }

  async show(
    id: string,
    { path, before, after }: { path: string; before: string; after: string },
  ): Promise<void> {
    const left = this.uri(id, 'before', path);
    const right = this.uri(id, 'after', path);
    this.texts.set(left.toString(), { id, text: before });
    this.texts.set(right.toString(), { id, text: after });
    await vscode.commands.executeCommand(
      'vscode.diff',
      left,
      right,
      `Karigar: ${path} (proposed change)`,
      { preview: true },
    );
  }

  forget(id: string): void {
    for (const [key, value] of this.texts) {
      if (value.id === id) this.texts.delete(key);
    }
  }
}
