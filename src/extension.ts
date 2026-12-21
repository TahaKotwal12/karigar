import * as vscode from 'vscode';
import { MODES, MODE_INFO, allowedModes } from './core/modes';
import { createSlashRegistry } from './core/slash';
import { createSettingsService } from './core/settings';
import { startVoiceTyping } from './host/dictation';
import { bundledPdf } from './host/pdfLoader';
import {
  CHAT_VIEW_ID,
  COMMAND_IDS,
  ChatController,
  ChatViewProvider,
  DEMO_REQUIREMENT,
  DEV_COMMAND_IDS,
  DIFF_SCHEME,
  DiffDocuments,
  createDemoBuild,
  createDiagnostics,
  createFolderWarning,
  createMcpHub,
  editorCodeIndex,
  editorCommands,
  editorProblems,
  openPlugins,
  settingsPlugins,
  createPipelineHost,
  createSessionAgents,
  PipelineController,
  modelLabel,
  NodeGit,
  SettingsController,
  SettingsPanel,
  registerCommands,
  VsCodeFileSystem,
  VsCodeSecrets,
  VsCodeSettings,
  VsCodeTerminal,
} from './host';

let shutDown: (() => Promise<void>) | undefined;

/** What the integration tests drive. Nothing is handed out outside a test run. */
export interface TestApi {
  chat: ChatController;
  pipeline: PipelineController;
  view: ChatViewProvider;
  /** Saves a checkpoint of the open folder and gives its id. */
  snapshot(label: string): Promise<string | undefined>;
}

export function activate(context: vscode.ExtensionContext): TestApi | undefined {
  const secrets = new VsCodeSecrets(context.secrets);
  const settings = new VsCodeSettings();
  const diagnostics = createDiagnostics(context, settings);
  const { log, note, logger } = diagnostics;
  const git = new NodeGit();
  const storage = context.globalStorageUri.fsPath;
  const terminal = new VsCodeTerminal();
  const diffs = new DiffDocuments();
  const shown: { view?: ChatViewProvider } = {};
  const fs = new VsCodeFileSystem();
  const mcp = createMcpHub({
    settings,
    secrets,
    storage,
    trusted: () => vscode.workspace.isTrusted,
    log,
  });
  const plugins = {
    settings,
    secrets,
    mcp,
    trusted: () => vscode.workspace.isTrusted,
  };
  const sessionDeps = {
    mcp,
    problems: editorProblems,
    code: editorCodeIndex,
    trusted: () => vscode.workspace.isTrusted,
    settings,
    secrets,
    storage,
    terminal,
    viewer: diffs,
    fs,
    git,
    root: () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
    demoRoot: vscode.Uri.joinPath(context.globalStorageUri, 'demo').fsPath,
    log,
    logger,
  };
  const agents = createSessionAgents(sessionDeps);
  diagnostics.hideWith(agents.redact);
  const host = createPipelineHost(sessionDeps, agents.setup);
  const settingsService = createSettingsService({
    settings,
    secrets,
    clock: { now: () => Date.now() },
  });
  const settingsPanel = new SettingsPanel(
    context.extensionUri,
    new SettingsController(settingsService, { log, plugins: settingsPlugins(plugins) }),
  );
  /** A quiet notice, only when the view is not on screen. It never grabs focus. */
  const tellUser = (text: string) => {
    if (shown.view?.visible) return;
    void vscode.window.showInformationMessage(text, 'Open chat').then((choice) => {
      if (choice) void vscode.commands.executeCommand(`${CHAT_VIEW_ID}.focus`);
    });
  };
  const developing = context.extensionMode === vscode.ExtensionMode.Development;
  const pipeline = new PipelineController({
    fs,
    storage,
    build: host.build,
    openFile: async (path) => {
      const document = await vscode.workspace.openTextDocument(vscode.Uri.file(path));
      await vscode.window.showTextDocument(document);
    },
    // Only while developing (F5): a scripted run that needs no API key.
    ...(developing && { demoBuild: createDemoBuild(sessionDeps) }),
    restore: host.restore,
    trusted: () => vscode.workspace.isTrusted,
    log,
    note,
    redact: agents.redact,
    mask: agents.mask,
    needsUser: () => tellUser('Karigar is waiting for your answer.'),
    chatUndoing: (): boolean => chat.undoing,
  });
  const chat = new ChatController(agents.create, {
    pdf: bundledPdf,
    dictate: () => startVoiceTyping(),
    log,
    note,
    openSettings: () => settingsPanel.open(),
    openPlugins: () => void openPlugins(plugins),
    model: () => modelLabel(settings),
    trusted: () => vscode.workspace.isTrusted,
    slash: { registry: createSlashRegistry(), rules: agents.rules },
    redact: agents.redact,
    mask: agents.mask,
    files: agents.files,
    history: agents.history,
    needsUser: () => tellUser('Karigar is waiting for your approval.'),
    pipelineBusy: (): boolean => pipeline.working,
  });
  shutDown = async () => {
    chat.stop();
    pipeline.pause();
    // Lets the stopped run save how it ended before the logs close.
    await chat.idle();
    await pipeline.dispose();
    await agents.dispose();
    terminal.dispose();
  };
  const view = new ChatViewProvider(
    context.extensionUri,
    chat,
    // The first-run card in the chat has its own controller over the same service.
    new SettingsController(settingsService, { log }),
    pipeline,
  );
  shown.view = view;
  // The mode in the status bar: click to pick another one.
  const modeItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  modeItem.command = COMMAND_IDS.pickMode;
  modeItem.tooltip = 'Karigar mode (click to change)';
  const showMode = () => {
    const mode = chat.mode;
    modeItem.text = `$(sparkle) Karigar: ${MODE_INFO[mode].label}`;
    modeItem.show();
  };
  chat.onStatus(showMode);
  showMode();
  context.subscriptions.push(
    modeItem,
    // Trusting the folder later opens Act and Pipeline without a restart.
    vscode.workspace.onDidGrantWorkspaceTrust(() => chat.refreshTrust()),
  );
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(CHAT_VIEW_ID, view),
    vscode.workspace.registerTextDocumentContentProvider(DIFF_SCHEME, diffs),
    { dispose: () => settingsPanel.dispose() },
    { dispose: () => mcp.dispose() },
    ...registerCommands(
      { secrets, settings, logger },
      chat,
      pipeline,
      () => settingsPanel.open(),
      async () => {
        const result = await pipeline.openLastReport();
        if (result === 'none') {
          void vscode.window.showInformationMessage(
            'There is no proof report yet. Finish a pipeline run first.',
          );
        } else if (result === 'failed') {
          void vscode.window.showWarningMessage(
            'The report could not be opened. Try again.',
          );
        }
      },
      async () => {
        const allowed = allowedModes(vscode.workspace.isTrusted);
        const picked = await vscode.window.showQuickPick(
          MODES.map((mode) => ({
            label: MODE_INFO[mode].label,
            description: MODE_INFO[mode].summary,
            detail: allowed.includes(mode)
              ? undefined
              : 'Trust this folder to use this mode.',
            mode,
          })),
          { title: 'Karigar mode' },
        );
        if (!picked) return;
        if (!allowed.includes(picked.mode)) {
          void vscode.window.showWarningMessage(
            'This folder is not trusted, so only Ask mode works. Trust the folder to use Act and Pipeline.',
          );
          return;
        }
        chat.setMode(picked.mode);
        if (picked.mode === 'pipeline') {
          await vscode.commands.executeCommand(`${CHAT_VIEW_ID}.focus`);
        }
      },
      () => diagnostics.exportBundle(agents, pipeline, git),
      plugins,
      editorCommands({
        fs,
        root: sessionDeps.root,
        chat: {
          get running() {
            return chat.busy;
          },
          compose: (text) => chat.compose(text),
          ask: (text) => chat.ask(text),
        },
        show: () => vscode.commands.executeCommand(`${CHAT_VIEW_ID}.focus`),
      }),
    ),
  );
  logger.info(`Karigar ${String(context.extension.packageJSON.version)} started`);
  if (developing) {
    // The command is hidden from the palette unless this is set (see package.json).
    void vscode.commands.executeCommand('setContext', 'karigar.devMode', true);
    context.subscriptions.push(
      vscode.commands.registerCommand(DEV_COMMAND_IDS.demoPipeline, async () => {
        await vscode.commands.executeCommand(`${CHAT_VIEW_ID}.focus`);
        void vscode.window.showInformationMessage(
          'Demo pipeline started. Open the Pipeline tab to watch it and answer its questions.',
        );
        pipeline.startDemo(DEMO_REQUIREMENT);
      }),
    );
  }
  // Karigar reads and changes only the first folder: say so when there are more.
  const checkFolders = createFolderWarning(
    (text) => void vscode.window.showWarningMessage(text),
  );
  const folderNames = () =>
    (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.name);
  checkFolders(folderNames());
  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() => checkFolders(folderNames())),
  );
  // VS Code is in this mode only when it was started to run tests.
  if (context.extensionMode !== vscode.ExtensionMode.Test) return undefined;
  const snapshot = async (label: string) => {
    const shadow = agents.setup.shadow(await agents.setup.workspace());
    return (await shadow.snapshot(label)).id;
  };
  return { chat, pipeline, view, snapshot };
}

export function deactivate(): Promise<void> | undefined {
  return shutDown?.();
}
