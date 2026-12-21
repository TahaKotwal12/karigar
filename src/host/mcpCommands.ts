/** "Karigar: Add MCP Server" and "Karigar: Manage MCP Servers". */
import * as vscode from 'vscode';
import { McpError } from '../core/errors';
import { checkAddress, readServers, secretName, SERVER_NAME } from '../core/mcp/config';
import type { McpServer } from '../core/mcp/config';
import { MCP_PRESETS, splitCommand, type McpPreset } from '../core/mcp/presets';
import type { SecretsPort, SettingsPort } from '../core/ports';
import { guarded } from './guarded';
import type { McpHub } from './mcpHub';

export interface McpCommandDeps {
  settings: SettingsPort;
  secrets: SecretsPort;
  mcp: Pick<McpHub, 'check' | 'forget'>;
  trusted(): boolean;
}

const KEY_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,60}$/;

const say = (text: string) =>
  void vscode.window.showInformationMessage(`Karigar: ${text}`);

const ask = (options: vscode.InputBoxOptions) =>
  vscode.window.showInputBox({ ignoreFocusOut: true, ...options });

const saved = (deps: McpCommandDeps) =>
  readServers(deps.settings.get('mcpServers')).servers;

/** Changes one entry and leaves the rest as the user wrote them, valid or not. */
async function save(deps: McpCommandDeps, name: string, server?: object) {
  const value = deps.settings.get('mcpServers');
  const list: unknown[] = Array.isArray(value) ? value : [];
  const named = (item: unknown) => (item as { name?: unknown } | null)?.name === name;
  const others = list.filter((item) => !named(item));
  await deps.settings.update('mcpServers', server ? [...others, server] : others);
}

const usableAddress = (text: string) => {
  try {
    checkAddress(text.trim());
    return undefined;
  } catch (error) {
    if (error instanceof McpError) return error.userMessage;
    throw error;
  }
};

/** The address or command of the new server; nothing when the user cancels. */
async function askWhere(preset: McpPreset): Promise<Partial<McpServer> | undefined> {
  if (preset.ask === 'address') {
    const url = await ask({ prompt: 'MCP server address', validateInput: usableAddress });
    if (!url) return undefined;
    if (!preset.askKeyStyle) return { url: url.trim() };
    const style = await vscode.window.showQuickPick(
      [
        { label: 'Bearer <key>', description: 'the usual way', auth: 'bearer' as const },
        { label: 'The key as it is', auth: 'raw' as const },
      ],
      { title: 'How does the server want its key?', ignoreFocusOut: true },
    );
    return style && { url: url.trim(), auth: style.auth };
  }
  if (preset.ask !== 'program') return {};
  const line = await ask({ prompt: 'Command that starts the server, with its words' });
  const [command, ...args] = splitCommand(line ?? '');
  return command ? { command, args } : undefined;
}

/** For a custom program: which variable gets the key, if it wants one. */
async function askKeyName(): Promise<{ keyEnv?: string } | undefined> {
  const name = await ask({
    prompt: 'Variable name for its key, such as API_KEY. Leave empty if it needs none.',
    validateInput: (text) =>
      !text || KEY_NAME.test(text) ? undefined : 'Use letters, digits and "_".',
  });
  if (name === undefined) return undefined;
  return name ? { keyEnv: name } : {};
}

const askKey = (prompt: string) =>
  ask({ prompt: `${prompt}. It is kept in VS Code's secret storage.`, password: true });

/** Downloading and running someone's program needs a clear yes. */
async function mayRun(server: { command?: string; args?: string[] }): Promise<boolean> {
  if (!server.command) return true;
  const line = [server.command, ...(server.args ?? [])].join(' ');
  const yes = 'Allow';
  const choice = await vscode.window.showWarningMessage(
    'Karigar will run this program on your computer whenever you use Act mode.',
    {
      modal: true,
      detail: `${line}\n\nIt may download code from the internet and can do anything you can. Add it only if you trust its maker.`,
    },
    yes,
  );
  return choice === yes;
}

async function test(deps: McpCommandDeps, server: McpServer): Promise<void> {
  if (!deps.trusted()) {
    say(`"${server.name}" is saved. Trust this folder to use it.`);
    return;
  }
  const names = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `Karigar: connecting to "${server.name}"…`,
    },
    () => deps.mcp.check(server),
  );
  say(
    `"${server.name}" works and has ${names.length} tool(s). Start a new chat in Act mode to use them.`,
  );
}

export function addMcpServer(deps: McpCommandDeps): Promise<void> {
  return guarded(async () => {
    const preset = await vscode.window.showQuickPick([...MCP_PRESETS], {
      title: 'Add an MCP server (a plug-in that gives Karigar more tools)',
      matchOnDetail: true,
      ignoreFocusOut: true,
    });
    if (!preset) return;
    const where = await askWhere(preset);
    if (!where) return;
    const taken = new Set(saved(deps).map((s) => s.name));
    const name = await ask({
      prompt: 'A short name for it',
      value: preset.server.name,
      validateInput: (text) => {
        if (!SERVER_NAME.test(text)) return 'Use small letters, digits and "-".';
        return taken.has(text) ? 'That name is used. Pick another.' : undefined;
      },
    });
    if (!name) return;
    const keyName = preset.ask === 'program' ? await askKeyName() : {};
    if (!keyName) return;
    const draft = { ...preset.server, ...where, ...keyName, name };
    if (!(await mayRun(draft))) return;
    let key = '';
    const prompt = preset.key?.prompt ?? (keyName.keyEnv && `Value of ${keyName.keyEnv}`);
    if (prompt) {
      const typed = await askKey(prompt);
      if (typed === undefined || (preset.key?.required && !typed.trim())) return;
      key = typed.trim();
    }
    // The secret first: a server must never be saved as ready without its key.
    if (key) await deps.secrets.store(secretName(name), key);
    else await deps.secrets.delete(secretName(name));
    await save(deps, name, draft);
    const server = saved(deps).find((s) => s.name === name);
    if (server) await test(deps, server);
  });
}

export function manageMcpServers(deps: McpCommandDeps): Promise<void> {
  return guarded(async () => {
    const servers = saved(deps);
    if (!servers.length) {
      say('No MCP server is added yet. Run "Karigar: Add MCP Server".');
      return;
    }
    const picked = await vscode.window.showQuickPick(
      servers.map((server) => ({
        label: server.name,
        description: server.enabled ? 'on' : 'off',
        detail: server.url ?? [server.command, ...server.args].join(' '),
        server,
      })),
      { title: 'Your MCP servers' },
    );
    if (!picked) return;
    const { server } = picked;
    const action = await vscode.window.showQuickPick(
      [
        { label: 'Test the connection', id: 'test' },
        { label: server.enabled ? 'Turn off' : 'Turn on', id: 'toggle' },
        { label: 'Set its key', id: 'key' },
        { label: 'Remove', id: 'remove' },
      ],
      { title: server.name },
    );
    if (action?.id === 'test') await test(deps, server);
    if (action?.id === 'toggle') {
      await save(deps, server.name, { ...server, enabled: !server.enabled });
      deps.mcp.forget(server.name);
      say(`"${server.name}" is ${server.enabled ? 'off' : 'on'} for new chats.`);
    }
    if (action?.id === 'key') {
      const key = await askKey('New key (leave empty to remove it)');
      if (key === undefined) return;
      if (key.trim()) await deps.secrets.store(secretName(server.name), key.trim());
      else await deps.secrets.delete(secretName(server.name));
      deps.mcp.forget(server.name);
      say(`Key ${key.trim() ? 'saved' : 'removed'} for "${server.name}".`);
    }
    if (action?.id === 'remove') {
      await save(deps, server.name);
      await deps.secrets.delete(secretName(server.name));
      deps.mcp.forget(server.name);
      say(`"${server.name}" was removed.`);
    }
  });
}

/** The plug-in button: with nothing added yet there is only one thing to do. */
export function openPlugins(deps: McpCommandDeps): Promise<void> {
  return guarded(async () => {
    if (!saved(deps).length) return addMcpServer(deps);
    const picked = await vscode.window.showQuickPick(
      [
        { label: 'Add a server', id: 'add' },
        { label: 'Manage your servers', id: 'manage' },
      ],
      { title: 'Plug-ins (MCP servers)' },
    );
    if (picked?.id === 'add') await addMcpServer(deps);
    if (picked?.id === 'manage') await manageMcpServers(deps);
  });
}

/** For the settings page. No address or command: either could hold a key. */
export const settingsPlugins = (deps: McpCommandDeps) => ({
  list: () =>
    saved(deps).map(({ name, enabled, url }) => ({
      name,
      enabled,
      kind: url === undefined ? ('program' as const) : ('address' as const),
    })),
  add: () => addMcpServer(deps),
  manage: () => manageMcpServers(deps),
});
