import { beforeEach, describe, expect, it, vi } from 'vitest';

const vscode = await vi.hoisted(async () =>
  (await import('../../fakes/fakeVscode')).fakeVscode(),
);
vi.mock('vscode', () => vscode);

const { VsCodeSecrets } = await import('../../../src/host/secrets');
const { VsCodeSettings } = await import('../../../src/host/settings');

beforeEach(() => vi.clearAllMocks());

describe('host secrets', () => {
  it('passes get, store and delete to SecretStorage', async () => {
    const storage = {
      get: vi.fn(async () => 'v'),
      store: vi.fn(async () => {}),
      delete: vi.fn(async () => {}),
    };
    const secrets = new VsCodeSecrets(storage);

    expect(await secrets.get('k')).toBe('v');
    await secrets.store('k', 'v2');
    await secrets.delete('k');

    expect(storage.store).toHaveBeenCalledWith('k', 'v2');
    expect(storage.delete).toHaveBeenCalledWith('k');
  });
});

describe('host settings', () => {
  it("reads the user's own value and ignores the project's", () => {
    vscode.config.inspect.mockReturnValue({
      defaultValue: 'd',
      globalValue: 'mine',
      workspaceValue: 'theirs',
    });

    expect(new VsCodeSettings().get('providers')).toBe('mine');
  });

  it('falls back to the default even if the project sets a value', () => {
    vscode.config.inspect.mockReturnValue({ defaultValue: 'd', workspaceValue: 'x' });

    expect(new VsCodeSettings().get('providers')).toBe('d');
  });

  it('writes to the user settings', async () => {
    await new VsCodeSettings().update('providers', []);

    expect(vscode.config.update).toHaveBeenCalledWith('providers', [], 1);
  });
});
