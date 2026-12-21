import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { secretKeyFor } from '../../../src/core/config';
import { startMockServer, type MockServer } from '../../contract/mockServer';
import { InMemorySecrets } from '../../fakes/inMemorySecrets';

const vscode = await vi.hoisted(async () =>
  (await import('../../fakes/fakeVscode')).fakeVscode(),
);
vi.mock('vscode', () => vscode);

const { setApiKey, testProvider } = await import('../../../src/host/providerCommands');

let server: MockServer;
beforeAll(async () => {
  server = await startMockServer();
});
afterAll(async () => {
  await server.close();
});
beforeEach(() => vi.resetAllMocks());

const KEY = 'sk-host-test-0123456789';

function setup(providers: unknown[] = []) {
  vscode.window.withProgress.mockImplementation((_o, task) =>
    task({}, { onCancellationRequested: () => ({ dispose: () => {} }) }),
  );
  const values: Record<string, unknown> = { providers };
  const settings = {
    get: (key: string) => values[key],
    update: vi.fn(async (key: string, value: unknown) => void (values[key] = value)),
  };
  return { deps: { settings, secrets: new InMemorySecrets() }, values, settings };
}

/** Answers the picker with the item whose label contains `text`. */
const pick = (text: string) =>
  vscode.window.showQuickPick.mockImplementationOnce(async (items: { label: string }[]) =>
    items.find((i) => i.label.includes(text)),
  );

const local = () => ({
  id: 'mine',
  presetId: 'custom',
  baseUrl: server.url,
  defaultModel: 'm',
});

const ok = {
  chunks: [
    'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\n',
    'data: [DONE]\n\n',
  ],
};

const shown = () =>
  JSON.stringify(
    [
      vscode.window.showInformationMessage,
      vscode.window.showErrorMessage,
      vscode.window.showWarningMessage,
    ].map((f) => f.mock.calls),
  );

describe('set API key', () => {
  it('adds a provider on first use and stores the key as a secret', async () => {
    const { deps, values } = setup();
    pick('OpenRouter');
    vscode.window.showInputBox
      .mockResolvedValueOnce('openrouter/free')
      .mockResolvedValueOnce(KEY);

    await setApiKey(deps);

    expect(values.providers).toEqual([
      {
        id: 'openrouter',
        presetId: 'openrouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        adapter: 'openai-compatible',
        defaultModel: 'openrouter/free',
      },
    ]);
    const key = secretKeyFor({ id: 'openrouter', baseUrl: 'https://openrouter.ai' });
    expect(await deps.secrets.get(key)).toBe(KEY);
    expect(vscode.window.showInputBox).toHaveBeenLastCalledWith(
      expect.objectContaining({ password: true }),
    );
    expect(JSON.stringify(values) + shown()).not.toContain(KEY);
  });

  it('removes the key when the box is left empty', async () => {
    const { deps } = setup([local()]);
    await deps.secrets.store(secretKeyFor(local()), KEY);
    pick('mine');
    vscode.window.showInputBox.mockResolvedValueOnce('');

    await setApiKey(deps);

    expect(await deps.secrets.get(secretKeyFor(local()))).toBeUndefined();
  });

  it('changes nothing when cancelled', async () => {
    const { deps, settings } = setup();
    vscode.window.showQuickPick.mockResolvedValueOnce(undefined);

    await setApiKey(deps);

    expect(settings.update).not.toHaveBeenCalled();
    expect(vscode.window.showInputBox).not.toHaveBeenCalled();
  });
});

describe('test provider connection', () => {
  it('says it works', async () => {
    const { deps } = setup([local()]);
    pick('mine');
    server.reply(ok);

    await testProvider(deps);

    expect(vscode.window.showInformationMessage).toHaveBeenCalledWith(
      expect.stringContaining('works'),
      'Choose model',
    );
  });

  it('explains a rejected key in plain words without showing it', async () => {
    const { deps } = setup([local()]);
    await deps.secrets.store(secretKeyFor(local()), KEY);
    pick('mine');
    server.reply({ status: 401, chunks: [`no ${KEY}`] });

    await testProvider(deps);

    expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(
      expect.stringContaining('rejected your API key'),
      'Choose model',
    );
    expect(shown()).not.toContain(KEY);
  });

  it('saves a model picked from the list', async () => {
    const { deps, values } = setup([local()]);
    pick('mine');
    pick('other-model');
    vscode.window.showInformationMessage.mockResolvedValueOnce('Choose model');
    server.reply(ok, {
      headers: { 'content-type': 'application/json' },
      chunks: ['{"data":[{"id":"other-model"}]}'],
    });

    await testProvider(deps);

    expect(values.providers).toEqual([{ ...local(), defaultModel: 'other-model' }]);
  });

  it('reports an unusable address instead of crashing', async () => {
    const { deps } = setup([{ ...local(), baseUrl: '' }]);
    pick('mine');

    await testProvider(deps);

    expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(
      expect.stringContaining('settings are not valid'),
    );
  });
});

describe('provider command edge cases', () => {
  const addCustom = (address: string) => {
    pick('Custom');
    vscode.window.showInputBox.mockResolvedValueOnce(address);
  };
  const cancelled = {
    onCancellationRequested: (listener: () => void) => {
      queueMicrotask(listener);
      return { dispose: () => {} };
    },
  };

  it.each(['localhost:1/v1', 'https://u:p@host.test', 'https://host.test?key=abc'])(
    'saves nothing for the address %s',
    async (address) => {
      const { deps, settings } = setup();
      addCustom(address);

      await setApiKey(deps);

      expect(settings.update).not.toHaveBeenCalled();
      expect(shown()).toContain('http');
    },
  );

  it('stays quiet when the test is cancelled', async () => {
    const { deps } = setup([local()]);
    pick('mine');
    vscode.window.withProgress.mockImplementation((_o, task) => task({}, cancelled));
    server.reply({ hang: 'no-response' });

    await testProvider(deps);

    expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
    expect(vscode.window.showInformationMessage).not.toHaveBeenCalled();
  });

  it('warns about a settings entry it had to skip', async () => {
    const { deps } = setup([{ ...local(), showThinking: 'true' }]);

    await setApiKey(deps);

    expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(
      expect.stringContaining('entry 1'),
    );
  });

  it('never overwrites a provider setting of the wrong type', async () => {
    const { deps, settings, values } = setup();
    values.providers = { typed: 'by hand' };
    addCustom(server.url);

    await setApiKey(deps);

    expect(settings.update).not.toHaveBeenCalled();
  });

  it('says a local service needs no key', async () => {
    const { deps } = setup([{ id: 'ollama', presetId: 'ollama' }]);
    pick('ollama');

    await setApiKey(deps);

    expect(vscode.window.showInputBox).not.toHaveBeenCalled();
    expect(shown()).toContain('no key');
  });

  it('suggests setting a key when none is saved and the key is rejected', async () => {
    const { deps } = setup([local()]);
    pick('mine');
    server.reply({ status: 401 });

    await testProvider(deps);

    expect(shown()).toContain('Karigar: Set API Key');
  });

  it('says so when the model list is empty', async () => {
    const { deps } = setup([local()]);
    pick('mine');
    vscode.window.showInformationMessage.mockResolvedValueOnce('Choose model');
    server.reply(ok, {
      headers: { 'content-type': 'application/json' },
      chunks: ['{"data":[]}'],
    });

    await testProvider(deps);

    expect(shown()).toContain('no models');
    expect(vscode.window.showQuickPick).toHaveBeenCalledTimes(1);
  });

  it.each([
    [undefined, 0],
    ['Send anyway', 1],
  ])('sends over plain http only if confirmed (%s)', async (answer, calls) => {
    const remote = { ...local(), baseUrl: 'http://api.example.invalid/v1' };
    const { deps } = setup([remote]);
    pick('mine');
    vscode.window.showWarningMessage.mockResolvedValueOnce(answer);
    const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('x'));

    await testProvider(deps);

    expect(network).toHaveBeenCalledTimes(calls);
    network.mockRestore();
  });
});

describe('provider command cancel', () => {
  it('stays quiet when reading the model list is cancelled', async () => {
    const { deps } = setup([local()]);
    pick('mine');
    vscode.window.showInformationMessage.mockResolvedValueOnce('Choose model');
    vscode.window.withProgress
      .mockImplementationOnce((_o, task) =>
        task({}, { onCancellationRequested: () => ({ dispose: () => {} }) }),
      )
      .mockImplementationOnce((_o, task) =>
        task(
          {},
          {
            onCancellationRequested: (listener: () => void) => {
              queueMicrotask(listener);
              return { dispose: () => {} };
            },
          },
        ),
      );
    server.reply(ok, { hang: 'no-response' });

    await testProvider(deps);

    expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
  });
});
