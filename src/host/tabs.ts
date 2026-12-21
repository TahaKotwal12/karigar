import * as vscode from 'vscode';

/**
 * Whether an editor tab still shows this text document. A document can stay in
 * memory for a while after its tab is closed, so the tabs are what count.
 */
export function hasTab(uri: vscode.Uri): boolean {
  return vscode.window.tabGroups.all.some((group) =>
    group.tabs.some(
      ({ input }) =>
        input instanceof vscode.TabInputText && input.uri.toString() === uri.toString(),
    ),
  );
}
