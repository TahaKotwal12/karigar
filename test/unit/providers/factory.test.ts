import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProviderProfile, secretKeyFor } from '../../../src/core/config';
import { createProvider } from '../../../src/core/providers/factory';
import { startMockServer, type MockServer } from '../../contract/mockServer';
import { InMemorySecrets } from '../../fakes/inMemorySecrets';

let server: MockServer;
beforeAll(async () => {
  server = await startMockServer();
});
afterAll(async () => {
  await server.close();
});

async function sendTo(presetId: string, extra: object = {}) {
  const profile = parseProviderProfile({
    id: 'p',
    presetId,
    baseUrl: server.url,
    defaultModel: 'm',
    ...extra,
  });
  if (!profile) throw new Error('bad profile');
  const secrets = new InMemorySecrets();
  await secrets.store(secretKeyFor(profile), 'stored-key-123456');
  server.reply({ status: 401 });
  const provider = await createProvider(profile, secrets);
  const result = await provider.testConnection();
  return { result, provider, request: server.requests[0] };
}

describe('provider factory', () => {
  it.each([
    ['openai', '/chat/completions', 'authorization'],
    ['azure', '/chat/completions', 'api-key'],
    ['anthropic', '/v1/messages', 'authorization'],
    ['gemini', '/models/m:streamGenerateContent?alt=sse', 'x-goog-api-key'],
  ])('builds the %s connector with the saved key', async (preset, url, header) => {
    const { request, result } = await sendTo(preset);

    expect(request?.url).toBe(url);
    expect(String(request?.headers[header])).toContain('stored-key-123456');
    expect(result.ok).toBe(false);
  });

  it('sends no key to a local preset', async () => {
    const { request } = await sendTo('ollama');

    expect(request?.headers.authorization).toBeUndefined();
  });

  it('does not send a key saved for a different address', async () => {
    const secrets = new InMemorySecrets();
    await secrets.store(
      secretKeyFor({ id: 'p', baseUrl: 'https://api.openai.com/v1' }),
      'stored-key-123456',
    );
    server.reply({ status: 401 });
    const profile = parseProviderProfile({
      id: 'p',
      presetId: 'openai',
      baseUrl: server.url,
    });

    await (await createProvider(profile!, secrets)).testConnection();

    expect(server.requests[0]?.headers.authorization).toBeUndefined();
  });

  it('applies preset defaults and then model overrides', async () => {
    const { provider } = await sendTo('anthropic');
    const profile = parseProviderProfile({ id: 'p', presetId: 'anthropic' });
    const tuned = await createProvider(profile!, new InMemorySecrets(), {
      caps: { contextWindow: 1000 },
    });

    expect(provider.capabilities('m').maxOutput).toBe(16_000);
    expect(tuned.capabilities('m').contextWindow).toBe(1000);
  });

  it('passes the thinking and caching switches through', async () => {
    await sendTo('anthropic', { showThinking: true, promptCaching: true });

    expect(JSON.parse(server.requests[0]?.body ?? '{}')).toMatchObject({
      thinking: { type: 'adaptive' },
      cache_control: { type: 'ephemeral' },
    });
  });
});
