import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { ChatController } from './controller';
import type { PipelineController } from './pipelineController';
import type { SettingsController } from './settingsController';
import { renderWebviewPage } from './webviewHtml';

export class ChatViewProvider implements vscode.WebviewViewProvider {
  private current?: vscode.WebviewView;

  /** True while the chat is on screen. */
  get visible(): boolean {
    return this.current?.visible === true;
  }

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly controller: ChatController,
    /** Answers the first-run card's settings messages. */
    private readonly settings?: SettingsController,
    /** Answers the pipeline view's messages. */
    private readonly pipeline?: PipelineController,
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    const { webview } = view;
    this.current = view;
    const built = vscode.Uri.joinPath(this.extensionUri, 'out', 'webview');
    // Only the built view files can be loaded, nothing from the user's project.
    webview.options = { enableScripts: true, localResourceRoots: [built] };

    const file = (name: string) =>
      webview.asWebviewUri(vscode.Uri.joinPath(built, name)).toString();
    const detach = this.controller.attach((message) => {
      void webview.postMessage(message);
    });
    const detachSettings = this.settings?.attach((message) => {
      void webview.postMessage(message);
    });
    const detachPipeline = this.pipeline?.attach((message) => {
      void webview.postMessage(message);
    });
    // Each controller ignores messages meant for the others.
    const listener = webview.onDidReceiveMessage((data: unknown) => {
      this.controller.receive(data);
      this.settings?.receive(data);
      this.pipeline?.receive(data);
    });
    view.onDidChangeVisibility?.(() => {
      if (!view.visible) this.controller.pageGone();
    });
    view.onDidDispose(() => {
      detach();
      detachSettings?.();
      detachPipeline?.();
      if (this.current === view) this.current = undefined;
      listener.dispose();
    });
    // Set last, so no message from the page can arrive before the listener.
    webview.html = renderWebviewPage({
      cspSource: webview.cspSource,
      nonce: randomBytes(16).toString('base64'),
      script: file('main.js'),
      style: file('main.css'),
    });
  }
}
