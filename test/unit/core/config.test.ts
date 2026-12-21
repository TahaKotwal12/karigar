import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BUDGET,
  DEFAULT_SAFETY,
  insecureUrl,
  loadConfig,
  parseProviderProfile,
  secretKeyFor,
  usableBaseUrl,
} from '../../../src/core/config';

const settings = (values: Record<string, unknown>) => ({
  get: (key: string) => values[key],
  update: async () => {},
});

describe('config', () => {
  it('fills every missing field of a provider from its preset', () => {
    expect(parseProviderProfile({ id: 'a', presetId: 'anthropic' })).toEqual({
      id: 'a',
      presetId: 'anthropic',
      adapter: 'anthropic',
      baseUrl: 'https://api.anthropic.com',
      defaultModel: 'claude-opus-5-5',
    });
  });

  it('treats a provider with only an id as a custom one', () => {
    expect(parseProviderProfile({ id: 'mine' })).toEqual({
      id: 'mine',
      presetId: 'custom',
      adapter: 'openai-compatible',
      baseUrl: '',
      defaultModel: '',
    });
  });

  it.each([
    ['no id', {}],
    ['an id with spaces', { id: 'a b' }],
    ['an unknown adapter', { id: 'a', adapter: 'x' }],
    ['not an object', 'a'],
  ])('rejects a provider with %s', (_name, value) => {
    expect(parseProviderProfile(value)).toBeUndefined();
  });

  it('gives defaults when nothing is set', () => {
    expect(loadConfig(settings({}))).toEqual({
      providers: [],
      models: {},
      roles: {},
      safety: DEFAULT_SAFETY,
      budget: DEFAULT_BUDGET,
      problems: [],
    });
  });

  it('keeps old settings usable by adding new fields', () => {
    const config = loadConfig(
      settings({
        models: { fast: { providerId: 'a', model: 'm' } },
        safety: { autoApproveReads: false },
        budget: { maxRetriesPerTask: 1 },
        roles: { planner: 'fast' },
      }),
    );

    expect(config.models.fast).toEqual({
      providerId: 'a',
      model: 'm',
      toolStrategy: 'auto',
      caps: {},
    });
    expect(config.safety).toEqual({ ...DEFAULT_SAFETY, autoApproveReads: false });
    expect(config.budget).toEqual({ ...DEFAULT_BUDGET, maxRetriesPerTask: 1 });
    expect(config.roles).toEqual({ planner: 'fast' });
    expect(config.problems).toEqual([]);
  });

  it('skips broken entries, reports them and keeps the rest', () => {
    const config = loadConfig(
      settings({
        providers: [{ id: 'ok' }, { nope: true }, { id: 'ok' }],
        models: { bad: { model: 'm' } },
        roles: { planner: 'missing' },
        safety: { autoApproveSafeCommands: 'yes', commandTimeoutSec: 5 },
        budget: 7,
      }),
    );

    expect(config.providers.map((p) => p.id)).toEqual(['ok']);
    expect(config.models).toEqual({});
    expect(config.roles).toEqual({});
    // A broken on/off switch is turned off.
    expect(config.safety).toEqual({ ...DEFAULT_SAFETY, commandTimeoutSec: 5 });
    expect(config.budget).toEqual(DEFAULT_BUDGET);
    expect(config.problems).toHaveLength(6);
  });

  it('ties a stored key to the address it was saved for', () => {
    const key = (baseUrl: string) => secretKeyFor({ id: 'a', baseUrl });

    expect(key('https://api.test/v1')).toBe(key('https://api.test/other'));
    expect(key('https://evil.test/v1')).not.toBe(key('https://api.test/v1'));
    expect(() => key('nonsense')).toThrow();
  });

  it.each([
    ['https://api.test', false],
    ['http://localhost:11434/v1', false],
    ['http://127.0.0.1:1', false],
    ['http://[::1]:1', false],
    ['http://192.168.1.5', false],
    ['http://10.0.0.2', false],
    ['http://172.20.0.1', false],
    ['http://api.test', true],
    ['http://10.evil.test', true],
    ['http://172.32.0.1', true],
  ])('says whether %s is unencrypted over the internet', (url, expected) => {
    expect(insecureUrl(url)).toBe(expected);
  });
});

describe('config safety nets', () => {
  it.each([
    'https://user:pass@host.test/v1',
    'https://host.test/v1?key=abc',
    'https://host.test/v1#x',
    'localhost:11434/v1',
    '127.0.0.1:8787/v1',
    'ftp://host.test',
    '',
  ])('refuses the address "%s"', (url) => {
    expect(usableBaseUrl(url)).toBe(false);
    expect(() => secretKeyFor({ id: 'a', baseUrl: url })).toThrow();
  });

  it('turns auto-approval off when its value is broken', () => {
    const safety = { autoApproveReads: 'false', autoApproveSafeCommands: 1 };

    expect(loadConfig(settings({ safety })).safety).toMatchObject({
      autoApproveReads: false,
      autoApproveSafeCommands: false,
    });
  });

  it('survives hostile values', () => {
    const config = loadConfig(
      settings({
        providers: null,
        models: JSON.parse('{"__proto__": {"providerId": "a", "model": "m"}}'),
        roles: [],
        safety: null,
        budget: { __proto__: null },
      }),
    );

    expect(config.models).toEqual({});
    expect(Object.getPrototypeOf(config.models)).toBe(Object.prototype);
    expect(config.safety).toEqual(DEFAULT_SAFETY);
  });
});
