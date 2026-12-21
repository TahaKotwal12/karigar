import { describe, expect, it } from 'vitest';
import { DEFAULT_BUDGET, DEFAULT_SAFETY, loadConfig } from '../../../src/core/config';
import type { SettingsPort } from '../../../src/core/ports';
import { createGeneralSettings } from '../../../src/core/settings/generalSettings';

function setup(initial: Record<string, unknown> = {}) {
  const store = new Map<string, unknown>(Object.entries(initial));
  const settings: SettingsPort = {
    get: (key) => store.get(key),
    update: async (key, value) => void store.set(key, value),
  };
  return { store, settings, service: createGeneralSettings({ settings }) };
}

const providers = [
  { id: 'groq', presetId: 'groq', defaultModel: 'm1' },
  { id: 'ollama', presetId: 'ollama', defaultModel: 'qwen3:8b' },
];

describe('generalSettings view', () => {
  it('offers each provider model and shows the defaults', () => {
    const { service } = setup({ providers });

    const view = service.generalView();

    expect(view.choices.map((c) => c.value)).toEqual(['groq:m1', 'ollama:qwen3:8b']);
    expect(view.roles.planner).toBe('');
    expect(view.safety).toEqual(DEFAULT_SAFETY);
    expect(view.budget).toEqual(DEFAULT_BUDGET);
  });

  it('shows no choices before any provider exists', () => {
    expect(setup().service.generalView().choices).toEqual([]);
  });
});

describe('generalSettings saveRole', () => {
  it('creates the model entry and assigns the role, keeping colons in names', async () => {
    const { service, settings, store } = setup({ providers });

    const result = await service.saveRole('developer', 'ollama:qwen3:8b');

    expect(result).toEqual({ ok: true });
    expect(store.get('roles')).toEqual({ developer: 'ollama:qwen3:8b' });
    expect(loadConfig(settings).roles.developer).toBe('ollama:qwen3:8b');
    expect(service.generalView().roles.developer).toBe('ollama:qwen3:8b');
  });

  it('reuses an existing model entry (and its overrides) under any key', async () => {
    const entry = { providerId: 'groq', model: 'm1', toolStrategy: 'xml', caps: {} };
    const { service, store } = setup({ providers, models: { mine: entry } });

    await service.saveRole('tester', 'groq:m1');

    expect(store.get('roles')).toEqual({ tester: 'mine' });
    expect(store.get('models')).toEqual({ mine: entry });
  });

  it('clears a role with an empty choice and leaves the others', async () => {
    const { service, store } = setup({ providers });
    await service.saveRole('tester', 'groq:m1');
    await service.saveRole('planner', 'groq:m1');

    await service.saveRole('tester', '');

    expect(store.get('roles')).toEqual({ planner: 'groq:m1' });
  });

  it.each([
    ['an unknown role', 'boss', 'groq:m1'],
    ['an unknown provider', 'tester', 'ghost:m1'],
    ['no model name', 'tester', 'groq:'],
    ['no colon', 'tester', 'groq'],
  ])('refuses %s and writes nothing', async (_name, role, choice) => {
    const { service, store } = setup({ providers });

    expect((await service.saveRole(role, choice)).ok).toBe(false);
    expect(store.get('roles')).toBeUndefined();
  });

  it('does not overwrite roles that are not an object', async () => {
    const { service, store } = setup({ providers, roles: ['x'] });

    expect((await service.saveRole('tester', 'groq:m1')).ok).toBe(false);
    expect(store.get('roles')).toEqual(['x']);
  });
});

describe('generalSettings saveSafety', () => {
  const good = {
    ...DEFAULT_SAFETY,
    autoApproveWrites: true,
    testPathGlobs: [' a/** ', 'b'],
  };

  it('saves the values, trims patterns and keeps fields the user typed by hand', async () => {
    const { service, store } = setup({ safety: { custom: 'keep' } });

    expect(await service.saveSafety(good)).toEqual({ ok: true });

    expect(store.get('safety')).toMatchObject({
      custom: 'keep',
      autoApproveWrites: true,
      testPathGlobs: ['a/**', 'b'],
    });
  });

  it.each([
    ['a zero time limit', { ...good, commandTimeoutSec: 0 }],
    ['a huge time limit', { ...good, commandTimeoutSec: 99999 }],
    ['a fractional time limit', { ...good, commandTimeoutSec: 1.5 }],
    ['an empty pattern', { ...good, testPathGlobs: ['a', ' '] }],
    ['a pattern with a line break', { ...good, testPathGlobs: ['a\nb'] }],
    [
      'too many patterns',
      { ...good, testPathGlobs: Array.from({ length: 101 }, () => 'a') },
    ],
    [
      'a switch that is not on or off',
      { ...good, autoApproveReads: 'yes' as unknown as boolean },
    ],
  ])('refuses %s and writes nothing', async (_name, input) => {
    const { service, store } = setup();

    expect((await service.saveSafety(input)).ok).toBe(false);
    expect(store.get('safety')).toBeUndefined();
  });

  it('does not overwrite settings that are not an object', async () => {
    const { service, store } = setup({ safety: 5 });

    expect((await service.saveSafety(good)).ok).toBe(false);
    expect(store.get('safety')).toBe(5);
  });
});

describe('generalSettings saveBudget', () => {
  it('saves limits and keeps fields typed by hand', async () => {
    const { service, store } = setup({ budget: { custom: 1 } });

    await service.saveBudget({ ...DEFAULT_BUDGET, maxCostUsdPerRun: 2.5 });

    expect(store.get('budget')).toMatchObject({ custom: 1, maxCostUsdPerRun: 2.5 });
  });

  it.each([
    ['negative tokens', { ...DEFAULT_BUDGET, maxTokensPerRun: -1 }],
    ['negative money', { ...DEFAULT_BUDGET, maxCostUsdPerRun: -0.5 }],
    ['not-a-number money', { ...DEFAULT_BUDGET, maxCostUsdPerRun: Number.NaN }],
    ['zero steps', { ...DEFAULT_BUDGET, maxIterations: 0 }],
    ['too many steps', { ...DEFAULT_BUDGET, maxIterations: 1001 }],
    ['too many retries', { ...DEFAULT_BUDGET, maxRetriesPerTask: 21 }],
  ])('refuses %s', async (_name, input) => {
    const { service, store } = setup();

    expect((await service.saveBudget(input)).ok).toBe(false);
    expect(store.get('budget')).toBeUndefined();
  });
});
