/**
 * Export and import of the settings that hold no secrets. An export is plain JSON
 * the user can copy. An import is checked, shown as a summary first, and applied
 * only on a second step. It can never switch on an auto-approve setting.
 */
import {
  DEFAULT_BUDGET,
  DEFAULT_SAFETY,
  ROLES,
  loadConfig,
  parseModelProfile,
  parseProviderProfile,
  usableBaseUrl,
  type KarigarConfig,
  type ModelProfile,
  type ProviderProfile,
} from '../config';
import type { SettingsPort } from '../ports';
import { checkBudget, checkSafety } from './generalSettings';

export const EXPORT_VERSION = 1;
export const MAX_IMPORT_CHARS = 200_000;

export type ImportOutcome =
  { ok: true; applied: boolean; summary: string[] } | { ok: false; message: string };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const fail = (message: string): { ok: false; message: string } => ({
  ok: false,
  message,
});

/** Plain JSON of the checked settings. Providers carry no key by their shape. */
export function exportConfig(config: KarigarConfig): string {
  const providers = config.providers.map((p) => ({
    id: p.id,
    presetId: p.presetId,
    baseUrl: p.baseUrl,
    adapter: p.adapter,
    defaultModel: p.defaultModel,
    ...(p.showThinking !== undefined && { showThinking: p.showThinking }),
    ...(p.promptCaching !== undefined && { promptCaching: p.promptCaching }),
  }));
  return JSON.stringify(
    {
      karigarConfigVersion: EXPORT_VERSION,
      providers,
      models: config.models,
      roles: config.roles,
      safety: config.safety,
      budget: config.budget,
    },
    null,
    2,
  );
}

const MAX_PROVIDERS = 50;
const MAX_MODELS = 100;
const SAFETY_KEYS = [
  'autoApproveReads',
  'autoApproveWrites',
  'autoApproveSafeCommands',
  'commandTimeoutSec',
  'testPathGlobs',
] as const;
const BUDGET_KEYS = [
  'maxTokensPerRun',
  'maxCostUsdPerRun',
  'maxIterations',
  'maxRetriesPerTask',
] as const;

/** Only the known fields are taken, so an extra or hostile key is never copied. */
function pick<T extends object>(
  defaults: T,
  given: Record<string, unknown>,
  keys: readonly (keyof T & string)[],
): T {
  const out = { ...defaults } as Record<string, unknown>;
  for (const key of keys) if (Object.hasOwn(given, key)) out[key] = given[key];
  return out as T;
}

interface Parsed {
  providers: ProviderProfile[];
  models: Record<string, ModelProfile>;
  roles: Record<string, string>;
  safety?: typeof DEFAULT_SAFETY;
  budget?: typeof DEFAULT_BUDGET;
}

function parse(text: string): Parsed | string {
  if (text.length > MAX_IMPORT_CHARS)
    return 'That file is too big to be Karigar settings. Paste only the text you exported.';
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return 'That is not valid JSON. Paste the whole text you exported.';
  }
  if (!isObject(data) || data.karigarConfigVersion !== EXPORT_VERSION) {
    return 'That does not look like a Karigar settings export (version 1). Paste the text from Export settings.';
  }
  const providers: ProviderProfile[] = [];
  const seen = new Set<string>();
  const listed = Array.isArray(data.providers) ? data.providers : [];
  if (listed.length > MAX_PROVIDERS)
    return `The file has more than ${MAX_PROVIDERS} providers. Remove some from the text.`;
  for (const entry of listed) {
    const profile = parseProviderProfile(entry);
    if (!profile || seen.has(profile.id) || !usableBaseUrl(profile.baseUrl)) {
      return 'A provider in the file is not valid (check its id and address).';
    }
    seen.add(profile.id);
    providers.push(profile);
  }
  const models: Record<string, ModelProfile> = {};
  const rawModels = Object.entries(isObject(data.models) ? data.models : {});
  if (rawModels.length > MAX_MODELS)
    return `The file has more than ${MAX_MODELS} model setups. Remove some from the text.`;
  for (const [key, value] of rawModels) {
    const model = parseModelProfile(value);
    if (!model || key === '__proto__')
      return `The model setup "${key}" is not valid. Fix or remove it in the text.`;
    models[key] = model;
  }
  const roles: Record<string, string> = {};
  for (const [role, key] of Object.entries(isObject(data.roles) ? data.roles : {})) {
    if (!(ROLES as readonly string[]).includes(role) || typeof key !== 'string') {
      return `The role "${role}" is not valid. Fix or remove it in the text.`;
    }
    roles[role] = key;
  }
  const out: Parsed = { providers, models, roles };
  if (isObject(data.safety)) {
    const picked = pick(DEFAULT_SAFETY, data.safety, SAFETY_KEYS);
    const problem = checkSafety(picked);
    if (problem) return `Safety settings in the file: ${problem}`;
    out.safety = picked;
  }
  if (isObject(data.budget)) {
    const picked = pick(DEFAULT_BUDGET, data.budget, BUDGET_KEYS);
    const problem = checkBudget(picked);
    if (problem) return `Budget settings in the file: ${problem}`;
    out.budget = picked;
  }
  return out;
}

const short = (line: string) => (line.length > 300 ? `${line.slice(0, 300)}…` : line);
const hand = (value: unknown): Record<string, unknown> => (isObject(value) ? value : {});

/**
 * Checks the text. With `apply` false it only describes what would change.
 * Providers and model setups are added or replaced by id (fields the user typed
 * by hand on a replaced entry are kept); everything else is left alone.
 */
export async function importConfig(
  settings: SettingsPort,
  text: string,
  apply: boolean,
): Promise<ImportOutcome> {
  const parsed = parse(text);
  if (typeof parsed === 'string') return fail(parsed);
  const current = loadConfig(settings);
  const notes: string[] = [];
  const lines: string[] = [];

  // Every model setup must point at a provider that will exist, and every role at a setup that will.
  const providerIds = new Set(
    [...current.providers, ...parsed.providers].map((p) => p.id),
  );
  for (const [key, model] of Object.entries(parsed.models)) {
    if (!providerIds.has(model.providerId)) {
      return fail(
        `The model setup "${key}" uses a provider that is not there. Fix or remove it in the text.`,
      );
    }
  }
  const modelKeys = new Set([
    ...Object.keys(current.models),
    ...Object.keys(parsed.models),
  ]);
  for (const [role, key] of Object.entries(parsed.roles)) {
    if (!modelKeys.has(key))
      return fail(
        `The role "${role}" uses a model setup that is not there. Fix or remove it in the text.`,
      );
  }

  for (const p of parsed.providers) {
    const old = current.providers.find((c) => c.id === p.id);
    lines.push(
      old
        ? `Provider ${p.id}: replaces the one at ${old.baseUrl}; your code will go to ${p.baseUrl}`
        : `Provider ${p.id}: new; your code will go to ${p.baseUrl}`,
    );
  }
  for (const [key, model] of Object.entries(parsed.models)) {
    const old = current.models[key];
    lines.push(
      old
        ? `Model setup ${key}: replaces ${old.model} on ${old.providerId} with ${model.model} on ${model.providerId}`
        : `Model setup ${key}: new, ${model.model} on ${model.providerId}`,
    );
  }
  for (const [role, key] of Object.entries(parsed.roles)) {
    if (current.roles[role as keyof typeof current.roles] !== key) {
      lines.push(`Role ${role}: now uses ${key}`);
    }
  }

  // Nothing in an imported file may switch on a setting that skips asking,
  // or make the protected test files fewer.
  let safety = parsed.safety;
  if (safety) {
    for (const flag of [
      'autoApproveWrites',
      'autoApproveSafeCommands',
      'autoApproveReads',
    ] as const) {
      if (safety[flag] && !current.safety[flag]) {
        safety = { ...safety, [flag]: false };
        notes.push(`"${flag}" stays off: an import cannot turn on skipping approvals.`);
      }
    }
    const union = [
      ...new Set([...current.safety.testPathGlobs, ...safety.testPathGlobs]),
    ];
    if (current.safety.testPathGlobs.some((g) => !safety?.testPathGlobs.includes(g))) {
      notes.push(
        'Your existing test file patterns are kept: an import can only add patterns.',
      );
    }
    safety = { ...safety, testPathGlobs: union };
    if (safety.commandTimeoutSec !== current.safety.commandTimeoutSec) {
      lines.push(
        `Command time limit: ${current.safety.commandTimeoutSec} s to ${safety.commandTimeoutSec} s`,
      );
    }
    for (const flag of [
      'autoApproveReads',
      'autoApproveWrites',
      'autoApproveSafeCommands',
    ] as const) {
      if (safety[flag] !== current.safety[flag])
        lines.push(`${flag}: ${current.safety[flag]} to ${safety[flag]}`);
    }
    if (union.length !== current.safety.testPathGlobs.length) {
      lines.push(
        `Test file patterns: ${union.length - current.safety.testPathGlobs.length} added`,
      );
    }
  }
  if (parsed.budget) {
    for (const key of BUDGET_KEYS) {
      if (parsed.budget[key] !== current.budget[key]) {
        lines.push(
          `${key}: ${current.budget[key]} to ${parsed.budget[key]} (0 means no limit for tokens and money)`,
        );
      }
    }
  }

  const summary = [
    ...lines,
    ...(lines.length ? [] : ['Nothing in the file would change your settings.']),
    'API keys are never part of an export: set them again after importing.',
    ...notes,
  ].map(short);
  if (!apply) return { ok: true, applied: false, summary };

  const providers = settings.get('providers');
  const models = settings.get('models');
  const roles = settings.get('roles');
  for (const [name, value] of [
    ['providers', providers],
    ['models', models],
    ['roles', roles],
  ] as const) {
    const wrongShape = name === 'providers' ? !Array.isArray(value) : !isObject(value);
    if (value !== undefined && wrongShape) {
      return fail(
        `karigar.${name} has the wrong shape, so Karigar will not overwrite it. Fix it in settings.json.`,
      );
    }
  }
  const list = Array.isArray(providers) ? providers : [];
  const incoming = new Map(parsed.providers.map((p) => [p.id, p]));
  const merged: unknown[] = list.map((entry) => {
    const id = parseProviderProfile(entry)?.id;
    const next = id ? incoming.get(id) : undefined;
    if (id && next) incoming.delete(id);
    return next ? { ...hand(entry), ...next } : entry;
  });
  if (parsed.providers.length) {
    await settings.update('providers', [...merged, ...incoming.values()]);
  }
  if (Object.keys(parsed.models).length) {
    const saved = hand(models);
    const next: Record<string, unknown> = { ...saved };
    for (const [key, model] of Object.entries(parsed.models)) {
      next[key] = { ...hand(saved[key]), ...model };
    }
    await settings.update('models', next);
  }
  if (Object.keys(parsed.roles).length) {
    await settings.update('roles', { ...hand(roles), ...parsed.roles });
  }
  if (safety) {
    const saved = hand(settings.get('safety'));
    const next: Record<string, unknown> = { ...saved };
    for (const key of SAFETY_KEYS) next[key] = safety[key];
    await settings.update('safety', next);
  }
  if (parsed.budget) {
    const saved = hand(settings.get('budget'));
    const next: Record<string, unknown> = { ...saved };
    for (const key of BUDGET_KEYS) next[key] = parsed.budget[key];
    await settings.update('budget', next);
  }
  return { ok: true, applied: true, summary };
}
