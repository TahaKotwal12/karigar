import { describe, expect, it } from 'vitest';
import { DEFAULT_BUDGET, DEFAULT_SAFETY, loadConfig } from '../../../src/core/config';
import type { SettingsPort } from '../../../src/core/ports';
import { exportConfig, importConfig } from '../../../src/core/settings/configTransfer';

function setup(initial: Record<string, unknown> = {}) {
  const store = new Map<string, unknown>(Object.entries(initial));
  const settings: SettingsPort = {
    get: (key) => store.get(key),
    update: async (key, value) => void store.set(key, value),
  };
  return { store, settings };
}

const provider = {
  id: 'groq',
  presetId: 'groq',
  baseUrl: 'https://api.groq.com/openai/v1',
  adapter: 'openai-compatible',
  defaultModel: 'm1',
};

const file = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ karigarConfigVersion: 1, providers: [provider], ...extra });

describe('exportConfig', () => {
  it('holds providers, models, roles, safety and budget, and nothing like a key', () => {
    const { settings } = setup({
      providers: [{ ...provider, apiKey: 'sk-should-never-leave', token: 'x' }],
    });

    const text = exportConfig(loadConfig(settings));

    const data = JSON.parse(text) as Record<string, unknown>;
    expect(data.karigarConfigVersion).toBe(1);
    expect(Object.keys(data).sort()).toEqual(
      ['karigarConfigVersion', 'budget', 'models', 'providers', 'roles', 'safety'].sort(),
    );
    expect(text).not.toContain('sk-should-never-leave');
    expect(text).not.toContain('token');
  });

  it('round-trips through an import into an empty setup', async () => {
    const source = setup({ providers: [provider], budget: { maxIterations: 7 } });
    const text = exportConfig(loadConfig(source.settings));
    const target = setup();

    const result = await importConfig(target.settings, text, true);

    expect(result.ok && result.applied).toBe(true);
    expect(loadConfig(target.settings).providers.map((p) => p.id)).toEqual(['groq']);
    expect(loadConfig(target.settings).budget.maxIterations).toBe(7);
  });
});

describe('importConfig check step', () => {
  it('describes the change, including where code will be sent, and writes nothing', async () => {
    const { settings, store } = setup();

    const result = await importConfig(
      settings,
      file({ budget: { maxIterations: 9 } }),
      false,
    );

    expect(result.ok && result.applied).toBe(false);
    const summary = result.ok ? result.summary.join('\n') : '';
    expect(summary).toContain('new; your code will go to https://api.groq.com/openai/v1');
    expect(summary).toMatch(/keys are never part of an export/i);
    expect(store.size).toBe(0);
  });

  it.each([
    ['text that is not JSON', 'hello'],
    ['JSON of the wrong kind', '{"a":1}'],
    ['a different version', '{"karigarConfigVersion":2}'],
    ['a huge text', ' '.repeat(200_001)],
    [
      'a provider with a password in its address',
      file({ providers: [{ ...provider, baseUrl: 'https://u:p@x.com/v1' }] }),
    ],
    ['a provider with a bad id', file({ providers: [{ ...provider, id: 'a b' }] })],
    ['the same provider twice', file({ providers: [provider, provider] })],
    ['an unknown role', file({ roles: { boss: 'k' } })],
    ['a broken model entry', file({ models: { k: { nope: 1 } } })],
    ['unsafe safety values', file({ safety: { commandTimeoutSec: 0 } })],
    ['unsafe budget values', file({ budget: { maxIterations: 0 } })],
  ])('refuses %s and changes nothing', async (_name, text) => {
    const { settings, store } = setup();

    for (const apply of [false, true]) {
      expect((await importConfig(settings, text, apply)).ok).toBe(false);
    }
    expect(store.size).toBe(0);
  });
});

describe('importConfig apply step', () => {
  it('adds new providers and replaces one with the same id, leaving the others as typed', async () => {
    const other = {
      id: 'mine',
      presetId: 'custom',
      baseUrl: 'https://x.dev/v1',
      extra: 'kept',
    };
    const { settings, store } = setup({
      providers: [other, { ...provider, defaultModel: 'old' }],
    });

    await importConfig(settings, file(), true);

    const saved = store.get('providers') as Record<string, unknown>[];
    expect(saved[0]).toEqual(other);
    expect(saved).toHaveLength(2);
    expect(saved[1]).toMatchObject({ id: 'groq', defaultModel: 'm1' });
  });

  it('never switches on a setting that skips asking, and says so', async () => {
    const { settings } = setup();
    const text = file({
      safety: {
        ...DEFAULT_SAFETY,
        autoApproveWrites: true,
        autoApproveSafeCommands: true,
      },
    });

    const result = await importConfig(settings, text, true);

    const safety = loadConfig(settings).safety;
    expect(safety.autoApproveWrites).toBe(false);
    expect(safety.autoApproveSafeCommands).toBe(false);
    expect(result.ok && result.summary.join('\n')).toMatch(
      /autoApproveWrites" stays off/,
    );
  });

  it('may keep a setting that is already on, and may switch one off', async () => {
    const { settings } = setup({ safety: { autoApproveWrites: true } });

    await importConfig(
      settings,
      file({
        safety: { ...DEFAULT_SAFETY, autoApproveWrites: true, autoApproveReads: false },
      }),
      true,
    );

    const safety = loadConfig(settings).safety;
    expect(safety.autoApproveWrites).toBe(true);
    expect(safety.autoApproveReads).toBe(false);
  });

  it('applies budget limits and keeps other typed budget fields', async () => {
    const { settings, store } = setup({ budget: { custom: 1 } });

    await importConfig(
      settings,
      file({ budget: { ...DEFAULT_BUDGET, maxIterations: 9 } }),
      true,
    );

    expect(store.get('budget')).toMatchObject({ custom: 1, maxIterations: 9 });
  });

  it('refuses to overwrite a provider list that is not a list', async () => {
    const { settings, store } = setup({ providers: { oops: true } });

    const result = await importConfig(settings, file(), true);

    expect(result.ok).toBe(false);
    expect(store.get('providers')).toEqual({ oops: true });
  });
});

describe('importConfig safety of the import itself', () => {
  const safe = (extra: Record<string, unknown>) =>
    file({ safety: { ...DEFAULT_SAFETY, ...extra } });

  it('can only add test file patterns, never remove them', async () => {
    const { settings } = setup();

    const result = await importConfig(
      settings,
      safe({ testPathGlobs: ['extra/**'] }),
      true,
    );

    const globs = loadConfig(settings).safety.testPathGlobs;
    expect(globs).toEqual(
      expect.arrayContaining([...DEFAULT_SAFETY.testPathGlobs, 'extra/**']),
    );
    expect(result.ok && result.summary.join('\n')).toMatch(/1 added/);
  });

  it('keeps the existing patterns when the file has none, and says so', async () => {
    const { settings } = setup();

    const result = await importConfig(settings, safe({ testPathGlobs: [] }), true);

    expect(loadConfig(settings).safety.testPathGlobs).toEqual(
      DEFAULT_SAFETY.testPathGlobs,
    );
    expect(result.ok && result.summary.join('\n')).toMatch(/can only add patterns/);
  });

  it('copies only known fields, so an extra flag or __proto__ never gets in', async () => {
    const { settings, store } = setup();
    const text =
      '{"karigarConfigVersion":1,"safety":{"autoApproveEverything":true,"__proto__":{"x":1}},"budget":{"surprise":1,"maxIterations":9}}';

    await importConfig(settings, text, true);

    expect(Object.keys(store.get('safety') as object).sort()).toEqual(
      Object.keys(DEFAULT_SAFETY).sort(),
    );
    expect(store.get('budget')).toEqual({ ...DEFAULT_BUDGET, maxIterations: 9 });
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it('refuses a model setup whose provider will not exist, and a role whose setup will not', async () => {
    const { settings, store } = setup();
    const model = { providerId: 'ghost', model: 'm', toolStrategy: 'auto', caps: {} };

    const a = await importConfig(settings, file({ models: { k: model } }), true);
    const b = await importConfig(settings, file({ roles: { planner: 'nope' } }), true);

    expect(a.ok).toBe(false);
    expect(b.ok).toBe(false);
    expect(store.size).toBe(0);
  });

  it('accepts a role that points at a setup already saved', async () => {
    const entry = { providerId: 'groq', model: 'm1', toolStrategy: 'auto', caps: {} };
    const { settings } = setup({ providers: [provider], models: { k: entry } });

    const result = await importConfig(settings, file({ roles: { planner: 'k' } }), true);

    expect(result.ok).toBe(true);
    expect(loadConfig(settings).roles.planner).toBe('k');
  });

  it('says when a provider replaces an existing one, with both addresses', async () => {
    const { settings } = setup({
      providers: [{ ...provider, baseUrl: 'https://old.example/v1' }],
    });
    const text = file({
      providers: [{ ...provider, baseUrl: 'https://new.example/v1' }],
    });

    const result = await importConfig(settings, text, false);

    const summary = result.ok ? result.summary.join('\n') : '';
    expect(summary).toContain('replaces the one at https://old.example/v1');
    expect(summary).toContain('https://new.example/v1');
  });

  it('says when a model setup is redirected to another provider', async () => {
    const old = { providerId: 'groq', model: 'm1', toolStrategy: 'auto', caps: {} };
    const other = { ...provider, id: 'evil', baseUrl: 'https://evil.example/v1' };
    const { settings } = setup({ providers: [provider], models: { k: old } });
    const text = file({
      providers: [other],
      models: { k: { ...old, providerId: 'evil' } },
    });

    const result = await importConfig(settings, text, false);

    expect(result.ok && result.summary.join('\n')).toMatch(
      /replaces m1 on groq with m1 on evil/,
    );
  });

  it('shows old and new budget and time limit values', async () => {
    const { settings } = setup();

    const result = await importConfig(
      settings,
      file({
        budget: { ...DEFAULT_BUDGET, maxTokensPerRun: 0, maxIterations: 900 },
        safety: { ...DEFAULT_SAFETY, commandTimeoutSec: 3000 },
      }),
      false,
    );

    const summary = result.ok ? result.summary.join('\n') : '';
    expect(summary).toContain('maxIterations: 25 to 900');
    expect(summary).toContain('Command time limit: 120 s to 3000 s');
  });

  it('keeps hand-typed fields on a provider and a model setup that are replaced', async () => {
    const entry = {
      providerId: 'groq',
      model: 'm1',
      toolStrategy: 'auto',
      caps: {},
      note: 'mine',
    };
    const { settings, store } = setup({
      providers: [{ ...provider, extra: 'kept' }],
      models: { k: entry },
    });

    await importConfig(
      settings,
      file({ models: { k: { ...entry, toolStrategy: 'xml', note: undefined } } }),
      true,
    );

    expect((store.get('providers') as Record<string, unknown>[])[0]).toMatchObject({
      extra: 'kept',
    });
    expect(
      (store.get('models') as Record<string, Record<string, unknown>>).k,
    ).toMatchObject({ toolStrategy: 'xml', note: 'mine' });
  });

  it('refuses a file with too many providers instead of building a huge reply', async () => {
    const many = Array.from({ length: 51 }, (_, i) => ({ ...provider, id: 'p' + i }));

    expect(
      (await importConfig(setup().settings, file({ providers: many }), false)).ok,
    ).toBe(false);
  });
});
