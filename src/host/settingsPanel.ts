import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { SettingsController } from './settingsController';
import { renderWebviewPage } from './webviewHtml';

/** The settings tab in the editor area. One at a time: opening again shows the same one. */
export class SettingsPanel {
  private panel?: vscode.WebviewPanel;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly controller: SettingsController,
  ) {}

  open(): void {
    if (this.panel) {
      this.panel.reveal();
      return;
    }
    const built = vscode.Uri.joinPath(this.extensionUri, 'out', 'webview');
    const panel = vscode.window.createWebviewPanel(
      'karigar.settings',
      'Karigar Settings',
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        localResourceRoots: [built],
        // Closing the tab drops the page, and with it anything typed in the form.
        retainContextWhenHidden: false,
      },
    );
    this.panel = panel;
    const { webview } = panel;
    const file = (name: string) =>
      webview.asWebviewUri(vscode.Uri.joinPath(built, name)).toString();
    const detach = this.controller.attach((message) => {
      void webview.postMessage(message);
    });
    const listener = webview.onDidReceiveMessage((data: unknown) =>
      this.controller.receive(data),
    );
    panel.onDidDispose(() => {
      detach();
      listener.dispose();
      this.panel = undefined;
    });
    webview.html = renderWebviewPage({
      cspSource: webview.cspSource,
      nonce: randomBytes(16).toString('base64'),
      script: file('main.js'),
      style: file('main.css'),
      view: 'settings',
    });
  }

  dispose(): void {
    this.panel?.dispose();
  }
}
