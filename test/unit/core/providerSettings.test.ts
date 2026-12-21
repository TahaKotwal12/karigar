import { describe, expect, it } from 'vitest';
import { AuthError } from '../../../src/core/errors';
import type { SettingsPort } from '../../../src/core/ports';
import { FakeProvider } from '../../../src/core/providers/fake';
import { createProviderSettings } from '../../../src/core/settings/providerSettings';
import type { ProviderProfile } from '../../../src/core/config';
import type { LLMProvider } from '../../../src/core/providers/types';
import { FakeClock } from '../../fakes/fakeClock';
import { InMemorySecrets } from '../../fakes/inMemorySecrets';

function setup(initial: unknown = undefined, provider?: LLMProvider) {
  const store = new Map<string, unknown>();
  if (initial !== undefined) store.set('providers', initial);
  const settings: SettingsPort = {
    get: (key) => store.get(key),
    update: async (key, value) => void store.set(key, value),
  };
  const secrets = new InMemorySecrets();
  const clock = new FakeClock(1000);
  const connected: ProviderProfile[] = [];
  const service = createProviderSettings({
    settings,
    secrets,
    clock,
    connect: async (profile) => {
      connected.push(profile);
      clock.advance(120);
      return provider ?? new FakeProvider([]);
    },
  });
  return { store, settings, secrets, service, connected, clock };
}

const ollama = {
  presetId: 'ollama',
  baseUrl: 'http://localhost:11434/v1',
  defaultModel: 'qwen3:8b',
};
const groq = {
  presetId: 'groq',
  baseUrl: 'https://api.groq.com/openai/v1',
  defaultModel: 'm',
};

describe('providerSettings view', () => {
  it('lists presets with the free-tier hint and no providers at first', async () => {
    const { service } = setup();

    const view = await service.view();

    expect(view.providers).toEqual([]);
    expect(view.presets.find((p) => p.id === 'ollama')?.freeTier).toMatch(/Free/);
    expect(view.presets.find((p) => p.id === 'ollama')?.needsKey).toBe(false);
    expect(view.presets.find((p) => p.id === 'groq')?.needsKey).toBe(true);
  });

  it('says whether a key is saved without ever returning it', async () => {
    const { service } = setup();
    await service.saveProvider({ ...groq, key: 'gsk_secret_value_123' });

    const view = await service.view();

    expect(view.providers[0]?.hasKey).toBe(true);
    expect(JSON.stringify(view)).not.toContain('gsk_secret_value_123');
  });

  it('reports a hand-edited entry that cannot be used instead of crashing', async () => {
    const { service } = setup([{ id: 'ok', presetId: 'ollama' }, { nope: 1 }]);

    const view = await service.view();

    expect(view.providers.map((p) => p.id)).toEqual(['ok']);
    expect(view.problems.join(' ')).toMatch(/entry 2/);
  });
});

describe('providerSettings saveProvider', () => {
  it('adds a provider with an id from the preset and stores the key under its address', async () => {
    const { service, secrets, store } = setup();

    const result = await service.saveProvider({ ...groq, key: ' gsk_abc ' });

    expect(result).toEqual({ ok: true });
    const saved = store.get('providers') as { id: string }[];
    expect(saved[0]?.id).toBe('groq');
    expect(await secrets.get('karigar.apiKey:groq:https://api.groq.com')).toBe('gsk_abc');
  });

  it('gives a second provider of the same kind its own id', async () => {
    const { service, store } = setup();
    await service.saveProvider(groq);
    await service.saveProvider(groq);

    expect((store.get('providers') as { id: string }[]).map((p) => p.id)).toEqual([
      'groq',
      'groq-2',
    ]);
  });

  it.each([
    ['an unknown provider kind', { ...groq, presetId: 'nope' }],
    ['a password in the address', { ...groq, baseUrl: 'https://u:p@x.com/v1' }],
    ['an address that is not http', { ...groq, baseUrl: 'ftp://x.com' }],
    ['an unfilled YOUR- address', { ...groq, baseUrl: 'https://YOUR-RESOURCE.x.com/v1' }],
    ['a key with a space inside', { ...groq, key: 'abc def' }],
    ['a model name with a control character', { ...groq, defaultModel: 'a\u0007b' }],
  ])('refuses %s and changes nothing', async (_name, input) => {
    const { service, store, secrets } = setup();

    const result = await service.saveProvider(input);

    expect(result.ok).toBe(false);
    expect(store.get('providers')).toBeUndefined();
    expect(await secrets.get('karigar.apiKey:groq:https://api.groq.com')).toBeUndefined();
  });

  it('keeps the key out of a refusal message', async () => {
    const { service } = setup();

    const result = await service.saveProvider({
      ...groq,
      baseUrl: 'nonsense',
      key: 'gsk_do_not_echo_999',
    });

    expect(JSON.stringify(result)).not.toContain('gsk_do_not_echo_999');
  });

  it('does not overwrite settings that are not a list', async () => {
    const { service, store } = setup({ oops: true });

    const result = await service.saveProvider(groq);

    expect(result.ok).toBe(false);
    expect(store.get('providers')).toEqual({ oops: true });
  });

  it('edits in place, leaves other entries as typed and keeps the key when none is sent', async () => {
    const odd = {
      id: 'mine',
      presetId: 'custom',
      baseUrl: 'https://x.dev/v1',
      extra: 'kept',
    };
    const { service, store, secrets } = setup([odd]);
    await service.saveProvider({ ...groq, key: 'k1' });

    const result = await service.saveProvider({
      ...groq,
      id: 'groq',
      defaultModel: 'other',
    });

    expect(result).toEqual({ ok: true });
    const saved = store.get('providers') as Record<string, unknown>[];
    expect(saved[0]).toEqual(odd);
    expect(saved[1]?.defaultModel).toBe('other');
    expect(await secrets.get('karigar.apiKey:groq:https://api.groq.com')).toBe('k1');
  });

  it('keeps extra fields and a hand-typed connector on the edited entry', async () => {
    const odd = {
      id: 'mine',
      presetId: 'custom',
      baseUrl: 'https://x.dev/v1',
      adapter: 'gemini',
      note: 'keep me',
    };
    const { service, store } = setup([odd]);

    await service.saveProvider({
      presetId: 'custom',
      id: 'mine',
      baseUrl: 'https://y.dev/v1',
      defaultModel: 'm',
    });

    expect((store.get('providers') as unknown[])[0]).toEqual({
      ...odd,
      baseUrl: 'https://y.dev/v1',
      defaultModel: 'm',
    });
  });

  it('removes the old key when the address changes, so it is never sent elsewhere', async () => {
    const { service, secrets } = setup();
    await service.saveProvider({ ...groq, key: 'k1' });

    await service.saveProvider({
      ...groq,
      id: 'groq',
      baseUrl: 'https://other.example/v1',
    });

    expect(await secrets.get('karigar.apiKey:groq:https://api.groq.com')).toBeUndefined();
    expect(
      await secrets.get('karigar.apiKey:groq:https://other.example'),
    ).toBeUndefined();
  });

  it('can remove a saved key', async () => {
    const { service, secrets } = setup();
    await service.saveProvider({ ...groq, key: 'k1' });

    await service.saveProvider({ ...groq, id: 'groq', removeKey: true });

    expect(await secrets.get('karigar.apiKey:groq:https://api.groq.com')).toBeUndefined();
  });

  it('refuses to edit a provider that is gone', async () => {
    const { service } = setup();

    expect((await service.saveProvider({ ...groq, id: 'ghost' })).ok).toBe(false);
  });
});

describe('providerSettings removeProvider', () => {
  it('removes the entry and its key and keeps other entries', async () => {
    const { service, store, secrets } = setup();
    await service.saveProvider({ ...groq, key: 'k1' });
    await service.saveProvider({ ...ollama });

    const result = await service.removeProvider('groq');

    expect(result).toEqual({ ok: true });
    expect((store.get('providers') as { id: string }[]).map((p) => p.id)).toEqual([
      'ollama',
    ]);
    expect(await secrets.get('karigar.apiKey:groq:https://api.groq.com')).toBeUndefined();
  });

  it('says so when it is not there', async () => {
    const { service } = setup();

    expect((await service.removeProvider('ghost')).ok).toBe(false);
  });
});

describe('providerSettings testConnection', () => {
  it('reports success with how long it took', async () => {
    const { service } = setup();
    await service.saveProvider(ollama);

    const result = await service.testConnection('ollama');

    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/works/);
    expect(result.ok && result.latencyMs).toBe(120);
  });

  it('explains a refused key in plain words and says when none is saved', async () => {
    const bad = new FakeProvider([], {
      connection: { ok: false, error: new AuthError() },
    });
    const { service } = setup(undefined, bad);
    await service.saveProvider(groq);

    const result = await service.testConnection('groq');

    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/No key is saved/);
  });

  it('asks before sending to plain http outside this network, and never connects', async () => {
    const { service, connected } = setup();
    await service.saveProvider({
      presetId: 'custom',
      baseUrl: 'http://example.com/v1',
      defaultModel: 'm',
    });

    const refused = await service.testConnection('custom');

    expect(refused).toMatchObject({ ok: false, needsConsent: true });
    expect(connected).toHaveLength(0);
    expect((await service.testConnection('custom', { allowInsecure: true })).ok).toBe(
      true,
    );
  });

  it('turns an unexpected failure into a plain message without its text', async () => {
    const { store, settings } = setup();
    const service = createProviderSettings({
      settings,
      secrets: new InMemorySecrets(),
      clock: new FakeClock(0),
      connect: async () => {
        throw new Error('boom sk-leaky-123');
      },
    });
    store.set('providers', [{ id: 'ollama', presetId: 'ollama' }]);

    const result = await service.testConnection('ollama');

    expect(result.ok).toBe(false);
    expect(result.message).not.toContain('sk-leaky-123');
  });

  it('says so when the provider is gone', async () => {
    const { service } = setup();

    expect((await service.testConnection('ghost')).ok).toBe(false);
  });
});

describe('providerSettings listModels', () => {
  it('returns sorted, unique, sane names', async () => {
    const provider = new FakeProvider([], {
      models: [{ id: 'b' }, { id: 'a' }, { id: 'a' }, { id: '' }, { id: 'x\u0007' }],
    });
    const { service } = setup(undefined, provider);
    await service.saveProvider(ollama);

    expect(await service.listModels('ollama')).toEqual({ ok: true, models: ['a', 'b'] });
  });

  it('says to type the name when the list is empty', async () => {
    const { service } = setup(undefined, new FakeProvider([], { models: [] }));
    await service.saveProvider(ollama);

    const result = await service.listModels('ollama');

    expect(result.ok).toBe(false);
  });

  it('does not ask a plain-http outside address for models', async () => {
    const { service, connected } = setup();
    await service.saveProvider({
      presetId: 'custom',
      baseUrl: 'http://example.com/v1',
      defaultModel: 'm',
    });

    expect((await service.listModels('custom')).ok).toBe(false);
    expect(connected).toHaveLength(0);
  });
});

describe('providerSettings saveModelOverride', () => {
  const base = { providerId: 'ollama', model: 'qwen3:8b', toolStrategy: 'xml' as const };

  it('saves the tool mode and context window and shows them in the view', async () => {
    const { service } = setup();
    await service.saveProvider(ollama);

    const result = await service.saveModelOverride({ ...base, contextWindow: 64_000 });

    expect(result).toEqual({ ok: true });
    expect((await service.view()).models).toEqual([
      {
        providerId: 'ollama',
        model: 'qwen3:8b',
        toolStrategy: 'xml',
        contextWindow: 64_000,
      },
    ]);
  });

  it('removes the context window when none is given, and keeps other typed fields', async () => {
    const typed = {
      'my-key': {
        providerId: 'ollama',
        model: 'qwen3:8b',
        temperature: 0.2,
        caps: { vision: true, contextWindow: 9000 },
      },
    };
    const { service, store } = setup();
    await service.saveProvider(ollama);
    store.set('models', typed);

    await service.saveModelOverride(base);

    expect(store.get('models')).toEqual({
      'my-key': {
        providerId: 'ollama',
        model: 'qwen3:8b',
        temperature: 0.2,
        toolStrategy: 'xml',
        caps: { vision: true },
      },
    });
  });

  it.each([
    ['a tiny window', { ...base, contextWindow: 12 }],
    ['a fraction', { ...base, contextWindow: 5000.5 }],
    ['an empty model', { ...base, model: ' ' }],
    ['a missing provider', { ...base, providerId: 'ghost' }],
    ['an unknown mode', { ...base, toolStrategy: 'magic' as 'xml' }],
  ])('refuses %s and writes nothing', async (_name, input) => {
    const { service, store } = setup();
    await service.saveProvider(ollama);

    expect((await service.saveModelOverride(input)).ok).toBe(false);
    expect(store.get('models')).toBeUndefined();
  });

  it('does not overwrite settings that are not an object', async () => {
    const { service, store } = setup();
    await service.saveProvider(ollama);
    store.set('models', ['oops']);

    expect((await service.saveModelOverride(base)).ok).toBe(false);
    expect(store.get('models')).toEqual(['oops']);
  });
});
