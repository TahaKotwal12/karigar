# VS Code API notes (checked 2026-12-08)

Facts from official sources. "(summary)" = read through a summariser, not word for word. "(our choice)" = Karigar advice, not a documented fact.

## This machine
- Node v24.21.0, npm 11.19.0, git 2.55.0.windows.5, `code` on PATH, VS Code 1.149.0.

## Current stable VS Code
- 1.149, released 2026-12-02. https://code.visualstudio.com/updates

## Scaffolding
https://code.visualstudio.com/api/get-started/your-first-extension
- Official way: `npx --package yo --package generator-code -- yo code`. Needs Node and Git (no version stated). F5 opens the Extension Development Host.
- (our choice) T1 writes the files by hand, so we do not run the generator.
- If a command is missing, check that `engines.vscode` fits the installed VS Code.

## Sidebar webview view
https://code.visualstudio.com/api/references/contribution-points
- `contributes.viewsContainers.activitybar[]`: `{ id, title, icon }`, all required. Icon: 24x24, centred, single colour, SVG recommended.
- `contributes.views.<containerId>[]`: `{ id, name }`.

https://github.com/microsoft/vscode-extension-samples/tree/main/webview-view-sample
- A webview view entry needs `"type": "webview"` (in the sample; not on the contribution-points page).

https://raw.githubusercontent.com/microsoft/vscode/main/src/vscode-dts/vscode.d.ts
- `window.registerWebviewViewProvider(viewId, provider, { webviewOptions?: { retainContextWhenHidden? } }): Disposable`. `viewId` matches the view `id`.
- (summary) `resolveWebviewView(webviewView, context, token)` runs when the view first becomes visible; set options and `html` there.
- You cannot send messages to a hidden webview view, even with `retainContextWhenHidden`.
- (our choice) For T17: the host keeps the state and resends it when the view becomes visible.

https://code.visualstudio.com/api/references/activation-events
- Since 1.74, contributed views and commands activate the extension without `activationEvents` entries.

## Webview rules
https://code.visualstudio.com/api/extension-guides/webview
- Scripts are off until `enableScripts: true`. Limit files with `localResourceRoots`; load them via `webview.asWebviewUri`.
- Add a CSP meta tag starting from `default-src 'none'`.
- Host to webview: `webview.postMessage`. Webview to host: `acquireVsCodeApi().postMessage` (call `acquireVsCodeApi` once only).
- Keep UI state with `getState`/`setState`; `retainContextWhenHidden` costs a lot of memory.
- Nonce: the guide does not cover it; the webview-view-sample (link above) uses `script-src 'nonce-...'`.
- (our choice) Make the nonce with Node `crypto`, not `Math.random` as the sample does.

## SecretStorage
https://raw.githubusercontent.com/microsoft/vscode/main/src/vscode-dts/vscode.d.ts
- `context.secrets`: `get(key)`, `store(key, value)`, `delete(key)`, `keys()`, `onDidChange` (event has `key`). All reads and writes are async.
- Unchecked: when `keys()` was added. Verify before picking an old `engines.vscode`.

https://code.visualstudio.com/api/extension-capabilities/common-capabilities
- Encrypted, not synced across machines. Desktop uses Electron `safeStorage`.

## Virtual documents (for showing diffs)
https://code.visualstudio.com/api/extension-guides/virtual-documents
- `workspace.registerTextDocumentContentProvider(scheme, provider)` returns a Disposable.
- `provideTextDocumentContent(uri)` returns the text. Optional `onDidChange` emitter: `fire(uri)` re-reads an open document.
- Open with `workspace.openTextDocument(uri)`. Virtual documents also appear in `workspace.textDocuments`, so check the scheme.
- Unchecked (from memory): these documents are read-only, so the T19 "Edit then approve" button needs another way to edit.
- The guide and `vscode.d.ts` disagree on several providers per scheme. (our choice) Register `karigar-diff` once.

## vscode.diff
https://code.visualstudio.com/api/references/commands
- Arguments: `left`, `right`, `title`, `options?` (column or `TextDocumentShowOptions`).
- (our choice) `commands.executeCommand('vscode.diff', leftUri, rightUri, title)`; the page does not state the argument types.

## For T1
- (our choice) `engines.vscode` should be the oldest version we actually test (docs/RELEASE_GUIDE.md); 1.149 is what is installed here.
- `@types/vscode` must not be newer than `engines.vscode` (from memory, not checked today).
