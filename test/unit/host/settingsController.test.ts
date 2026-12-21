import { describe, expect, it } from 'vitest';
import type { SettingsPort } from '../../../src/core/ports';
import { AuthError } from '../../../src/core/errors';
import { FakeProvider } from '../../../src/core/providers/fake';
import { createSettingsService } from '../../../src/core/settings';
import { SettingsController } from '../../../src/host/settingsController';
import type { SettingsToWebview } from '../../../webview/src/settingsProtocol';
import { FakeClock } from '../../fakes/fakeClock';
import { InMemorySecrets } from '../../fakes/inMemorySecrets';

const KEY = 'sk-live-TOPSECRET-0123456789';

function setup(provider = new FakeProvider([], { models: [{ id: 'm1' }] })) {
  const store = new Map<string, unknown>();
  const settings: SettingsPort = {
    get: (k) => store.get(k),
    update: async (k, v) => void store.set(k, v),
  };
  const secrets = new InMemorySecrets();
  const service = createSettingsService({
    settings,
    secrets,
    clock: new FakeClock(0),
    connect: async () => provider,
  });
  const controller = new SettingsController(service);
  const sent: SettingsToWebview[] = [];
  const detach = controller.attach((m) => sent.push(m));
  const send = async (data: unknown) => {
    controller.receive(data);
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
  };
  return { controller, sent, send, store, secrets, detach };
}

const save = (extra: object = {}) => ({
  type: 'settings_save_provider',
  n: 1,
  input: {
    presetId: 'groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'm',
    key: KEY,
    ...extra,
  },
});

describe('settingsController', () => {
  it('sends the first state on load: presets and no providers', async () => {
    const { send, sent } = setup();

    await send({ type: 'settings_load' });

    const state = sent[0];
    expect(state?.type === 'settings_state' && state.providers).toEqual([]);
    expect(state?.type === 'settings_state' && state.presets.length).toBeGreaterThan(5);
  });

  it('never sends the typed key back: not after a save, a test, a model list or a removal', async () => {
    const { send, sent, secrets } = setup();

    await send(save());
    await send({ type: 'settings_test', n: 2, id: 'groq' });
    await send({ type: 'settings_models', n: 3, id: 'groq' });
    await send({ type: 'settings_remove_provider', n: 4, id: 'groq' });

    expect(sent.length).toBeGreaterThan(4);
    expect(JSON.stringify(sent)).not.toContain(KEY);
    expect(await secrets.get('karigar.apiKey:groq:https://api.groq.com')).toBeUndefined();
  });

  it('shows hasKey true after saving, and still not the key', async () => {
    const { send, sent, secrets } = setup();

    await send(save());

    const state = sent.filter((m) => m.type === 'settings_state').at(-1);
    expect(state?.type === 'settings_state' && state.providers[0]?.hasKey).toBe(true);
    expect(await secrets.get('karigar.apiKey:groq:https://api.groq.com')).toBe(KEY);
    expect(JSON.stringify(sent)).not.toContain(KEY);
  });

  it('keeps the key out of the refusal when the form is wrong', async () => {
    const { send, sent } = setup();

    await send(save({ baseUrl: 'not a url' }));

    const done = sent.find((m) => m.type === 'settings_done');
    expect(done).toMatchObject({ ok: false });
    expect(JSON.stringify(sent)).not.toContain(KEY);
  });

  it('pairs a test result with its question and gives a plain message', async () => {
    const bad = new FakeProvider([], {
      connection: { ok: false, error: new AuthError() },
    });
    const { send, sent } = setup(bad);
    await send(save());

    await send({ type: 'settings_test', n: 7, id: 'groq' });

    const result = sent.find((m) => m.type === 'settings_test_result');
    expect(result).toMatchObject({ n: 7, id: 'groq', ok: false });
  });

  it('answers a model list request with names, or a message when it fails', async () => {
    const { send, sent } = setup();
    await send(save());

    await send({ type: 'settings_models', n: 5, id: 'groq' });
    await send({ type: 'settings_models', n: 6, id: 'ghost' });

    const results = sent.filter((m) => m.type === 'settings_models_result');
    expect(results[0]).toMatchObject({ n: 5, ok: true, models: ['m1'] });
    expect(results[1]).toMatchObject({ n: 6, ok: false, models: [] });
  });

  it.each([
    ['an unknown message', { type: 'format_disk' }],
    ['an extra field', { type: 'settings_load', key: KEY }],
    ['an over-long key', save({ key: 'k'.repeat(5000) })],
    ['a non-object', 'hello'],
  ])('ignores %s', async (_name, data) => {
    const { send, sent, store } = setup();

    await send(data);

    expect(sent).toEqual([]);
    expect(store.get('providers')).toBeUndefined();
  });

  it('stops sending after the tab closes', async () => {
    const { send, sent, detach } = setup();
    detach();

    await send({ type: 'settings_load' });

    expect(sent).toEqual([]);
  });

  it('logs an unexpected crash without sending it to the tab', async () => {
    const errors: unknown[] = [];
    const service = createSettingsService({
      settings: { get: () => undefined, update: async () => undefined },
      secrets: new InMemorySecrets(),
      clock: new FakeClock(0),
    });
    service.view = async () => {
      throw new Error('disk on fire');
    };
    const controller = new SettingsController(service, { log: (e) => errors.push(e) });
    const sent: SettingsToWebview[] = [];
    controller.attach((m) => sent.push(m));

    controller.receive({ type: 'settings_load' });
    await new Promise((r) => setTimeout(r, 0));

    expect(errors).toHaveLength(1);
    expect(sent).toEqual([]);
  });

  it('answers a save that crashed, so the tab never waits for ever, and keeps the key out', async () => {
    const { send, sent, store } = setup();
    const real = store.set.bind(store);
    store.set = () => {
      throw new Error(`disk full while saving ${KEY}`);
    };

    await send(save());

    store.set = real;
    expect(sent).toEqual([
      { type: 'settings_done', n: 1, ok: false, message: expect.any(String) },
    ]);
    expect(JSON.stringify(sent)).not.toContain(KEY);
  });
});

describe('settingsController roles, safety, budget and transfer', () => {
  it('sends the general view with every state, and answers role, safety and budget saves', async () => {
    const { send, sent } = setup();
    await send(save());

    await send({ type: 'settings_save_role', n: 2, role: 'planner', choice: 'groq:m' });
    await send({
      type: 'settings_save_budget',
      n: 3,
      budget: {
        maxTokensPerRun: 0,
        maxCostUsdPerRun: 1,
        maxIterations: 9,
        maxRetriesPerTask: 1,
      },
    });
    await send({
      type: 'settings_save_safety',
      n: 4,
      safety: {
        autoApproveReads: true,
        autoApproveWrites: false,
        autoApproveSafeCommands: false,
        commandTimeoutSec: 0,
        testPathGlobs: [],
      },
    });

    const done = sent.filter((m) => m.type === 'settings_done');
    expect(done.map((m) => m.type === 'settings_done' && [m.n, m.ok])).toEqual([
      [1, true],
      [2, true],
      [3, true],
      [4, false],
    ]);
    const general = sent.filter((m) => m.type === 'settings_general').at(-1);
    expect(general?.type === 'settings_general' && general.roles.planner).toBe('groq:m');
    expect(general?.type === 'settings_general' && general.budget.maxIterations).toBe(9);
  });

  it('exports text with no key in it, even right after a key was saved', async () => {
    const { send, sent } = setup();
    await send(save());

    await send({ type: 'settings_export', n: 5 });

    const out = sent.find((m) => m.type === 'settings_exported');
    expect(out?.type === 'settings_exported' && out.text).toContain('"groq"');
    expect(JSON.stringify(sent)).not.toContain(KEY);
  });

  it('checks an import without changing anything, then applies it on the second step', async () => {
    const { send, sent, store } = setup();
    const text = JSON.stringify({
      karigarConfigVersion: 1,
      providers: [
        {
          id: 'o',
          presetId: 'ollama',
          baseUrl: 'http://localhost:11434/v1',
          adapter: 'openai-compatible',
          defaultModel: 'q',
        },
      ],
    });

    await send({ type: 'settings_import', n: 6, text, apply: false });
    expect(store.get('providers')).toBeUndefined();
    await send({ type: 'settings_import', n: 7, text, apply: true });

    const results = sent.filter((m) => m.type === 'settings_imported');
    expect(
      results.map((m) => m.type === 'settings_imported' && [m.ok, m.applied]),
    ).toEqual([
      [true, false],
      [true, true],
    ]);
    expect((store.get('providers') as { id: string }[])[0]?.id).toBe('o');
  });

  it('answers a bad import with a plain message', async () => {
    const { send, sent } = setup();

    await send({ type: 'settings_import', n: 8, text: 'nonsense', apply: true });

    expect(sent.at(-1)).toMatchObject({
      type: 'settings_imported',
      ok: false,
      applied: false,
    });
  });

  it('ignores a role outside the list and an over-long import', async () => {
    const { send, sent } = setup();

    await send({ type: 'settings_save_role', n: 1, role: 'boss', choice: '' });
    await send({
      type: 'settings_import',
      n: 2,
      text: 'x'.repeat(200_001),
      apply: false,
    });

    expect(sent).toEqual([]);
  });
});

describe('settings controller plug-ins', () => {
  it('sends the list on load and again after the menu closes', async () => {
    const service = createSettingsService({
      settings: { get: () => undefined, update: async () => undefined },
      secrets: new InMemorySecrets(),
      clock: new FakeClock(0),
    });
    const servers: { name: string; enabled: boolean; kind: 'address' }[] = [];
    const controller = new SettingsController(service, {
      plugins: {
        list: () => [...servers],
        add: async () => {
          servers.push({ name: 'one', enabled: true, kind: 'address' });
        },
        manage: async () => undefined,
      },
    });
    const sent: SettingsToWebview[] = [];
    controller.attach((m) => sent.push(m));
    const lists = () => sent.filter((m) => m.type === 'settings_plugins');

    controller.receive({ type: 'settings_load' });
    await new Promise((r) => setTimeout(r, 0));
    controller.receive({ type: 'settings_plugins', action: 'add' });
    await new Promise((r) => setTimeout(r, 0));

    expect(lists().map((m) => m.servers.length)).toEqual([0, 1]);
  });
});
