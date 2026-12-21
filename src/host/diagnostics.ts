/** The VS Code side of the log and the debug bundle. */
import { homedir, release } from 'node:os';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { Redact } from '../core/errors';
import type { GitPort, SettingsPort } from '../core/ports';
import { redact } from '../core/safety/redact';
import { collectBundle, exportDebugBundle, type BundleUi } from './debugBundle';
import { createLogBook } from './logBook';
import { hasTab } from './tabs';
import type { PipelineController } from './pipelineController';
import type { createSessionAgents } from './sessionAgent';

const SAVE = 'Save…';

const ui: BundleUi = {
  async preview(text) {
    const document = await vscode.workspace.openTextDocument({
      content: text,
      language: 'json',
    });
    await vscode.window.showTextDocument(document, { preview: false });
    return () => (hasTab(document.uri) ? document.getText() : undefined);
  },
  async confirm() {
    const choice = await vscode.window.showInformationMessage(
      'This is everything the debug bundle will contain. Delete anything you do not want to share, then save it.',
      SAVE,
    );
    return choice === SAVE;
  },
  async pickFile() {
    const uri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(join(homedir(), 'karigar-debug.json')),
      filters: { JSON: ['json'] },
    });
    return uri?.toString();
  },
  async save(path, text) {
    const bytes = new TextEncoder().encode(text);
    await vscode.workspace.fs.writeFile(vscode.Uri.parse(path), bytes);
  },
  tell: (text) => void vscode.window.showInformationMessage(text),
};

export function createDiagnostics(
  context: vscode.ExtensionContext,
  settings: SettingsPort,
) {
  const channel = vscode.window.createOutputChannel('Karigar');
  context.subscriptions.push(channel);
  /** Until the saved keys are known, only key-shaped text can be hidden. */
  let hide: Redact = redact;
  const book = createLogBook({
    write: (line) => channel.appendLine(line),
    level: () => settings.get('logLevel'),
    redact: (text) => hide(text),
  });
  const log = book.problem;

  /** For "Karigar: Export Debug Bundle". */
  const exportBundle = (
    agents: ReturnType<typeof createSessionAgents>,
    pipeline: PipelineController,
    git: GitPort,
  ) =>
    exportDebugBundle(
      async () =>
        collectBundle({
          versions: {
            karigar: String(context.extension.packageJSON.version),
            vscode: vscode.version,
            node: process.versions.node,
            platform: `${process.platform} ${process.arch} ${release()}`,
            git: await git.isAvailable(),
            trustedFolder: vscode.workspace.isTrusted,
          },
          settings,
          learnKeys: agents.setup.learnKeys,
          lastChat: () => agents.lastChat(),
          lastRun: async () => {
            const [run] = await pipeline.store.list();
            return (
              run && { status: run.status, events: await pipeline.store.events(run.id) }
            );
          },
          logs: book.recent,
          home: homedir(),
          redact: agents.redact,
          log,
        }),
      ui,
      log,
    );

  return {
    logger: book.logger,
    note: book.note,
    log,
    hideWith: (known: Redact) => (hide = known),
    exportBundle,
  };
}
