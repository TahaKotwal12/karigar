import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseProviderProfile, type ProviderProfile } from '../../../src/core/config';
import { createConnector } from '../../../src/core/providers/connect';

const secrets = {
  get: async () => 'k',
  store: async () => {},
  delete: async () => {},
};
const profileFor = (presetId: string) =>
  parseProviderProfile({ id: presetId, presetId }) as ProviderProfile;
const openrouter = profileFor('openrouter');

const listed = (id: string, parameters: string[]) => ({
  id,
  context_length: 131_000,
  supported_parameters: parameters,
});
const LIST = {
  data: [listed('with-tools', ['tools']), listed('no-tools', ['temperature'])],
};

const fetch = vi.fn<typeof globalThis.fetch>();
const answer = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  fetch.mockReset();
  fetch.mockImplementation(() => answer(LIST));
  vi.stubGlobal('fetch', fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('connecting to a model', () => {
  it('learns from the model list that a model has native tools', async () => {
    const provider = await createConnector(secrets)(openrouter, { model: 'with-tools' });

    expect(provider.capabilities('with-tools')).toMatchObject({
      nativeTools: true,
      contextWindow: 131_000,
    });
    expect(String(fetch.mock.calls[0]?.[0])).toBe('https://openrouter.ai/api/v1/models');
  });

  it.each(['no-tools', 'not-in-the-list'])('stays with text for %s', async (model) => {
    const provider = await createConnector(secrets)(openrouter, { model });

    expect(provider.capabilities(model).nativeTools).toBe(false);
  });

  it('asks once for each provider and model', async () => {
    const connect = createConnector(secrets);

    await connect(openrouter, { model: 'with-tools' });
    const again = await connect(openrouter, { model: 'with-tools' });

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(again.capabilities('with-tools').nativeTools).toBe(true);
  });

  it('asks again for the same model name at another address', async () => {
    const connect = createConnector(secrets);
    const other = { ...openrouter, baseUrl: 'http://localhost:9999/v1' };

    await connect(openrouter, { model: 'with-tools' });
    await connect(other, { model: 'with-tools' });

    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['answers with an error', () => answer({ error: 'no' }, 500)],
    ['cannot be reached', () => Promise.reject(new TypeError('offline'))],
    ['is not a model list', () => answer('<html>')],
  ])('carries on in text when the list %s, and asks again later', async (_, reply) => {
    fetch.mockImplementation(reply);
    let clock = 0;
    const connect = createConnector(secrets, { now: () => clock });

    const provider = await connect(openrouter, { model: 'with-tools' });
    expect(provider.capabilities('with-tools').nativeTools).toBe(false);

    fetch.mockImplementation(() => answer(LIST));
    clock += 61_000;
    const later = await connect(openrouter, { model: 'with-tools' });
    expect(later.capabilities('with-tools').nativeTools).toBe(true);
  });

  it('does not wait for a list that never comes', async () => {
    fetch.mockImplementation(
      (_, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('stopped')));
        }),
    );

    const connect = createConnector(secrets, { limitMs: 20 });
    const provider = await connect(openrouter, { model: 'with-tools' });

    expect(provider.capabilities('with-tools').nativeTools).toBe(false);
  });

  it('does not ask a failing provider again within a minute', async () => {
    fetch.mockImplementation(() => answer({}, 500));
    const connect = createConnector(secrets);

    // A pipeline connects several models in a row: only the first one waits.
    await connect(openrouter, { model: 'with-tools' });
    await connect(openrouter, { model: 'no-tools' });

    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the provider is already known for tools', profileFor('groq')],
    ['the connector always uses tools', profileFor('anthropic')],
    [
      'the address is not encrypted',
      { ...openrouter, baseUrl: 'http://models.example.com/v1' },
    ],
  ])('makes no extra request when %s', async (_, profile) => {
    await createConnector(secrets)(profile, { model: 'with-tools' });

    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([0, -5])('ignores a listed context size of %d', async (size) => {
    const odd = { id: 'odd', context_length: size, supported_parameters: ['tools'] };
    fetch.mockImplementation(() => answer({ data: [odd] }));

    const provider = await createConnector(secrets)(openrouter, { model: 'odd' });

    expect(provider.capabilities('odd')).toMatchObject({
      nativeTools: true,
      contextWindow: 32_000,
    });
  });

  it('lets what the user set win over the list', async () => {
    const use = { model: 'with-tools', caps: { contextWindow: 8000 } };

    const provider = await createConnector(secrets)(openrouter, use);

    expect(provider.capabilities('with-tools')).toMatchObject({
      nativeTools: true,
      contextWindow: 8000,
    });
  });
});
