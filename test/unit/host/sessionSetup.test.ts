import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { selectStrategy } from '../../../src/core/toolcalls/select';
import type { SessionDeps } from '../../../src/host/sessionAgent';
import { createSessionSetup } from '../../../src/host/sessionSetup';

const fetch = vi.fn<typeof globalThis.fetch>();

beforeEach(() => {
  fetch.mockReset();
  fetch.mockImplementation(() =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          data: [
            {
              id: 'with-tools',
              context_length: 131_000,
              supported_parameters: ['tools'],
            },
          ],
        }),
      ),
    ),
  );
  vi.stubGlobal('fetch', fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** Only the settings and the key store: nothing else is needed to pick a model. */
function setupWith(settings: Record<string, unknown>) {
  const deps = {
    settings: { get: (key: string) => settings[key] },
    secrets: { get: async () => 'k', store: async () => {}, delete: async () => {} },
  } as unknown as SessionDeps;
  return createSessionSetup(deps);
}

const providers = [{ id: 'or', presetId: 'openrouter', defaultModel: 'with-tools' }];

describe('session models', () => {
  it('gives the chat a model that knows it has native tools', async () => {
    const setup = setupWith({ providers });

    const { main } = await setup.models(setup.config());

    expect(main.provider.capabilities(main.model).nativeTools).toBe(true);
  });

  it('does the same for a role with its own model', async () => {
    const setup = setupWith({
      providers,
      models: { coder: { providerId: 'or', model: 'with-tools' } },
      roles: { developer: 'coder' },
    });

    const role = await setup.modelFor(setup.config(), 'developer');

    expect(role?.provider.capabilities('with-tools').nativeTools).toBe(true);
  });

  it('gives the summarizer the same context size as the main model', async () => {
    const setup = setupWith({ providers });

    const { main, summarizer } = await setup.models(setup.config());

    expect(summarizer.provider.capabilities(summarizer.model).contextWindow).toBe(
      main.provider.capabilities(main.model).contextWindow,
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps the tool mode the user chose, and still learns the size', async () => {
    const setup = setupWith({
      providers,
      models: {
        mine: { providerId: 'or', model: 'with-tools', toolStrategy: 'xml' },
      },
      roles: { default: 'mine' },
    });

    const { main, profile } = await setup.models(setup.config());

    const caps = main.provider.capabilities(main.model);
    expect(caps.contextWindow).toBe(131_000);
    expect(selectStrategy(profile?.toolStrategy ?? 'auto', caps).kind).toBe('xml');
  });
});
