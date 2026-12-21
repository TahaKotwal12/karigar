import * as vscode from 'vscode';
import type { ChatController } from './controller';
import { COMMAND_IDS } from './ids';
import { addMcpServer, manageMcpServers, type McpCommandDeps } from './mcpCommands';
import { setApiKey, testProvider, type ProviderDeps } from './providerCommands';

export function registerCommands(
  deps: ProviderDeps,
  chat: Pick<ChatController, 'newChat' | 'stop'>,
  pipeline: { stop(): void },
  openSettings: () => void,
  openLastReport: () => unknown,
  pickMode: () => unknown,
  exportDebugBundle: () => unknown,
  mcp: McpCommandDeps,
  editor: { ask(): unknown; fix(): unknown },
): vscode.Disposable[] {
  const handlers: Record<keyof typeof COMMAND_IDS, () => unknown> = {
    newTask: () => chat.newChat(),
    stop: () => {
      chat.stop();
      pipeline.stop();
    },
    openSettings,
    setApiKey: () => setApiKey(deps),
    testConnection: () => testProvider(deps),
    openLastReport,
    pickMode,
    exportDebugBundle,
    addMcpServer: () => addMcpServer(mcp),
    manageMcpServers: () => manageMcpServers(mcp),
    askAboutSelection: () => editor.ask(),
    fixThis: () => editor.fix(),
  };
  return Object.entries(COMMAND_IDS).map(([name, id]) =>
    vscode.commands.registerCommand(id, handlers[name as keyof typeof COMMAND_IDS]),
  );
}
