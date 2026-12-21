/** Runs a menu command and shows a plain-words message if it fails. */
import * as vscode from 'vscode';
import { AbortedError, KarigarError } from '../core/errors';

export async function guarded(work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    // The user pressed Cancel; that needs no message.
    if (error instanceof AbortedError) return;
    const message =
      error instanceof KarigarError
        ? error.userMessage
        : 'Something went wrong. Try again.';
    // Not waited for: the caller must not hang until the message is closed.
    void vscode.window.showErrorMessage(`Karigar: ${message}`);
  }
}
