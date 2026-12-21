import { beforeEach, describe, expect, it, vi } from 'vitest';
import { McpError } from '../../../src/core/errors';
import { readServers } from '../../../src/core/mcp/config';
import { MCP_PRESETS, splitCommand } from '../../../src/core/mcp/presets';
import { fakeVscode } from '../../fakes/fakeVscode';
import { InMemorySecrets } from '../../fakes/inMemorySecrets';

const vscode = fakeVscode();
vi.mock('vscode', () => vscode);
const { addMcpServer, manageMcpServers, openPlugins, settingsPlugins } =
  await import('../../../src/host/mcpCommands');

type Items = { id?: string; label: string; server?: { name: string } }[];

function setup(list: unknown[] = [], trusted = true) {
  const value = { list };
  const secrets = new InMemorySecrets();
  const checked: string[] = [];
  const forgotten: string[] = [];
  const deps = {
    settings: {
      get: () => value.list,
      update: async (_key: string, next: unknown) => {
        value.list = next as unknown[];
      },
    },
    secrets,
    trusted: () => trusted,
    mcp: {
      forget: (name: string) => void forgotten.push(name),
      check: async (server: { name: string }) => {
        checked.push(server.name);
        return ['a', 'b'];
      },
    },
  };
  return { deps, value, secrets, checked, forgotten };
}

/** Picks entries by id or label, in order. */
function picks(...wanted: string[]) {
  vscode.window.showQuickPick.mockImplementation(async (items: Items) => {
    const next = wanted.shift();
    return items.find((i) => (i.id ?? i.label) === next || i.label === next);
  });
}

function types(...answers: (string | undefined)[]) {
  vscode.window.showInputBox.mockImplementation(async () => answers.shift());
}

const label = (id: string) => MCP_PRESETS.find((p) => p.id === id)!.label;
const info = () => vscode.window.showInformationMessage.mock.calls.join(' ');

beforeEach(() => vi.clearAllMocks());

describe('mcp/presets', () => {
  it.each(MCP_PRESETS.filter((p) => !p.ask).map((p) => [p.id, p] as const))(
    'gives a valid server when the entry is %s',
    (_id, preset) => {
      expect(readServers([preset.server]).bad).toBe(0);
    },
  );

  it('splits a command when parts are in quotes', () => {
    expect(splitCommand(' node "C:/My Files/a.js"  --x ')).toEqual([
      'node',
      'C:/My Files/a.js',
      '--x',
    ]);
    expect(splitCommand('  ')).toEqual([]);
  });
});

describe('mcp/commands', () => {
  it('saves a ready-made server and tests it', async () => {
    const { deps, value, checked, secrets } = setup();
    picks(label('context7'));
    types('context7', '');
    await addMcpServer(deps);
    expect(value.list).toEqual([
      { name: 'context7', url: 'https://mcp.context7.com/mcp' },
    ]);
    expect(await secrets.get('karigar.mcp.context7')).toBeUndefined();
    expect(checked).toEqual(['context7']);
    expect(info()).toContain('2 tool(s)');
  });

  it('keeps the key out of the settings when one is typed', async () => {
    const { deps, value, secrets } = setup();
    picks(label('checkmarx'), 'The key as it is');
    types('https://cx.test/api/security-mcp/mcp', 'checkmarx', 'the-key');
    await addMcpServer(deps);
    expect(value.list).toEqual([
      { name: 'checkmarx', url: 'https://cx.test/api/security-mcp/mcp', auth: 'raw' },
    ]);
    expect(JSON.stringify(value.list)).not.toContain('the-key');
    expect(await secrets.get('karigar.mcp.checkmarx')).toBe('the-key');
  });

  it('runs a program only after a clear yes', async () => {
    const { deps, value } = setup();
    picks(label('playwright'));
    types('playwright');
    vscode.window.showWarningMessage.mockResolvedValueOnce(undefined);
    await addMcpServer(deps);
    expect(value.list).toEqual([]);

    picks(label('playwright'));
    types('playwright');
    vscode.window.showWarningMessage.mockResolvedValueOnce('Allow');
    await addMcpServer(deps);
    expect(value.list).toHaveLength(1);
    expect(String(vscode.window.showWarningMessage.mock.calls[1]?.[0])).toContain('run');
  });

  it('saves a custom program with the name of its key variable', async () => {
    const { deps, value, secrets } = setup();
    picks(label('custom-program'));
    types('npx -y my-server', 'mine', 'API_KEY', 'v');
    vscode.window.showWarningMessage.mockResolvedValueOnce('Allow');
    await addMcpServer(deps);
    expect(value.list).toEqual([
      { name: 'mine', command: 'npx', args: ['-y', 'my-server'], keyEnv: 'API_KEY' },
    ]);
    expect(await secrets.get('karigar.mcp.mine')).toBe('v');
  });

  it('saves nothing when a needed key is left empty', async () => {
    const { deps, value } = setup();
    picks(label('github'));
    types('github', '  ');
    await addMcpServer(deps);
    expect(value.list).toEqual([]);
  });

  it('shows the plain message when the new server does not answer', async () => {
    const { deps } = setup();
    deps.mcp.check = async () => {
      throw new McpError('connect');
    };
    picks(label('semgrep'));
    types('semgrep');
    await addMcpServer(deps);
    expect(String(vscode.window.showErrorMessage.mock.calls[0]?.[0])).toContain(
      'did not answer',
    );
  });

  it('does not connect when the folder is not trusted', async () => {
    const { deps, checked } = setup([], false);
    picks(label('semgrep'));
    types('semgrep');
    await addMcpServer(deps);
    expect(checked).toEqual([]);
    expect(info()).toContain('Trust this folder');
  });

  const two = [{ name: 'one', url: 'https://one.test' }, { name: 'broken entry' }];

  it('turns a server off and keeps the other entries as written', async () => {
    const { deps, value, forgotten } = setup([...two]);
    picks('one', 'toggle');
    await manageMcpServers(deps);
    expect(forgotten).toEqual(['one']);
    expect(value.list).toEqual([
      { name: 'broken entry' },
      expect.objectContaining({ name: 'one', enabled: false }),
    ]);
  });

  it('removes a server together with its key', async () => {
    const { deps, value, secrets } = setup([...two]);
    await secrets.store('karigar.mcp.one', 'k');
    picks('one', 'remove');
    await manageMcpServers(deps);
    expect(value.list).toEqual([{ name: 'broken entry' }]);
    expect(await secrets.get('karigar.mcp.one')).toBeUndefined();
  });

  it('says how to add one when there is none', async () => {
    await manageMcpServers(setup().deps);
    expect(info()).toContain('Add MCP Server');
  });
});

describe('mcp/menu', () => {
  it('goes straight to Add when there is no server', async () => {
    const titles: string[] = [];
    vscode.window.showQuickPick.mockImplementation(async (_items, options) => {
      titles.push((options as { title: string }).title);
      return undefined;
    });
    await openPlugins(setup().deps);
    expect(titles).toEqual([expect.stringContaining('Add an MCP server')]);
  });

  it('offers Add or Manage when there are servers', async () => {
    const { deps } = setup([{ name: 'one', url: 'https://one.test' }]);
    const titles: string[] = [];
    vscode.window.showQuickPick.mockImplementation(
      async (items: Items, options: { title: string }) => {
        titles.push(options.title);
        return items.find((i) => i.id === 'manage');
      },
    );
    await openPlugins(deps);
    expect(titles).toEqual(['Plug-ins (MCP servers)', 'Your MCP servers']);
  });

  it('shows the settings page only names, on or off, and the kind', () => {
    const { deps } = setup([
      { name: 'one', url: 'https://one.test/?key=abc' },
      { name: 'two', command: 'npx', args: ['--key', 'abc'], enabled: false },
    ]);
    expect(settingsPlugins(deps).list()).toEqual([
      { name: 'one', enabled: true, kind: 'address' },
      { name: 'two', enabled: false, kind: 'program' },
    ]);
  });
});
