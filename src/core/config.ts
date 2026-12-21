/**
 * The shape of Karigar's settings. Settings are typed by people, so every value is
 * checked: missing fields get defaults and broken entries are skipped and named
 * in `problems`, never allowed to stop the extension.
 */
import * as z from 'zod';
import { ConfigError } from './errors';
import type { SettingsPort } from './ports';
import { PRESETS } from './providers/presets';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const positive = z.number().int().positive();

const providerSchema = z.object({
  id,
  presetId: z.string().default('custom'),
  baseUrl: z.string().optional(),
  adapter: z.enum(['openai-compatible', 'anthropic', 'gemini']).optional(),
  defaultModel: z.string().optional(),
  showThinking: z.boolean().optional(),
  promptCaching: z.boolean().optional(),
});

const capsSchema = z.object({
  contextWindow: positive.optional(),
  maxOutput: positive.optional(),
  nativeTools: z.boolean().optional(),
  vision: z.boolean().optional(),
  reasoning: z.boolean().optional(),
  inputPricePerM: z.number().nonnegative().optional(),
  outputPricePerM: z.number().nonnegative().optional(),
});

const modelSchema = z.object({
  providerId: id,
  model: z.string().min(1),
  toolStrategy: z.enum(['auto', 'native', 'xml']).default('auto'),
  caps: capsSchema.default({}),
  temperature: z.number().min(0).max(2).optional(),
  maxOutput: positive.optional(),
});

/** `default` is used by any role without its own model. */
export const ROLES = [
  'default',
  'planner',
  'architect',
  'tester',
  'developer',
  'reviewer',
  'summarizer',
] as const;
export type Role = (typeof ROLES)[number];
export type RoleAssignments = Partial<Record<Role, string>>;

// Must match the defaults in package.json (checked by test/unit/manifest.test.ts).
export const DEFAULT_SAFETY = {
  autoApproveReads: true,
  autoApproveWrites: false,
  autoApproveSafeCommands: false,
  commandTimeoutSec: 120,
  testPathGlobs: [
    '**/test/**',
    '**/tests/**',
    '**/__tests__/**',
    '**/*.test.*',
    '**/*.spec.*',
    '**/test_*.py',
    '**/*_test.go',
    '**/conftest.py',
    '**/spec/**',
    '**/*_spec.rb',
  ],
};

/** 0 means no limit. */
export const DEFAULT_BUDGET = {
  maxTokensPerRun: 0,
  maxCostUsdPerRun: 0,
  maxIterations: 25,
  maxRetriesPerTask: 3,
};

export type SafetySettings = typeof DEFAULT_SAFETY;
export type BudgetSettings = typeof DEFAULT_BUDGET;

const SAFETY_FIELDS = {
  autoApproveReads: z.boolean(),
  autoApproveWrites: z.boolean(),
  autoApproveSafeCommands: z.boolean(),
  commandTimeoutSec: positive,
  testPathGlobs: z.array(z.string()),
};

const BUDGET_FIELDS = {
  maxTokensPerRun: z.number().int().nonnegative(),
  maxCostUsdPerRun: z.number().nonnegative(),
  maxIterations: positive,
  maxRetriesPerTask: z.number().int().nonnegative(),
};

/** A model entry from settings or an imported file; undefined when it is not valid. */
export function parseModelProfile(value: unknown): ModelProfile | undefined {
  return modelSchema.safeParse(value).data;
}

export type ProviderProfile = Required<
  Pick<z.infer<typeof providerSchema>, 'id' | 'presetId' | 'baseUrl' | 'adapter'>
> &
  z.infer<typeof providerSchema> & { defaultModel: string };
export type ModelProfile = z.infer<typeof modelSchema>;

export interface KarigarConfig {
  providers: ProviderProfile[];
  models: Record<string, ModelProfile>;
  roles: RoleAssignments;
  safety: SafetySettings;
  budget: BudgetSettings;
  /** Plain-words notes about settings that were ignored. */
  problems: string[];
}

/** Returns the profile with missing fields taken from its preset. */
export function parseProviderProfile(value: unknown): ProviderProfile | undefined {
  const parsed = providerSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const preset = PRESETS.find((p) => p.id === parsed.data.presetId);
  return {
    ...parsed.data,
    baseUrl: parsed.data.baseUrl ?? preset?.baseUrl ?? '',
    adapter: parsed.data.adapter ?? preset?.adapter ?? 'openai-compatible',
    defaultModel: parsed.data.defaultModel ?? preset?.defaultModels[0] ?? '',
  };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function section(name: string, value: unknown, problems: string[]) {
  if (value === undefined) return {};
  if (isObject(value)) return value;
  problems.push(
    `karigar.${name} is not an object and was ignored. Fix it in settings.json.`,
  );
  return {};
}

/**
 * Takes each valid field. A missing one gets its default, and so does a broken one,
 * except that a broken on/off switch is turned off: a typo must never approve more.
 */
function withDefaults<T extends object>(
  name: string,
  value: unknown,
  defaults: T,
  fields: Record<keyof T, z.ZodType>,
  problems: string[],
): T {
  const given = section(name, value, problems);
  const result = { ...defaults } as Record<string, unknown>;
  for (const [key, schema] of Object.entries<z.ZodType>(fields)) {
    if (given[key] === undefined) continue;
    const parsed = schema.safeParse(given[key]);
    if (parsed.success) result[key] = parsed.data;
    else {
      if (typeof result[key] === 'boolean') result[key] = false;
      problems.push(
        `karigar.${name}.${key} is not valid; a careful value is used. Fix it in settings.json.`,
      );
    }
  }
  return result as T;
}

function readProviders(value: unknown, problems: string[]): ProviderProfile[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    problems.push(
      'karigar.providers is not a list and was ignored. Fix it in settings.json.',
    );
    return [];
  }
  const found = new Map<string, ProviderProfile>();
  value.forEach((entry, index) => {
    const profile = parseProviderProfile(entry);
    if (!profile || found.has(profile.id)) {
      problems.push(
        `karigar.providers entry ${index + 1} is not valid or repeats an id. Fix it in settings.json.`,
      );
    } else found.set(profile.id, profile);
  });
  return [...found.values()];
}

export function loadConfig(settings: SettingsPort): KarigarConfig {
  const problems: string[] = [];
  const providers = readProviders(settings.get('providers'), problems);

  const models: Record<string, ModelProfile> = {};
  const rawModels = section('models', settings.get('models'), problems);
  for (const [key, value] of Object.entries(rawModels)) {
    const parsed = modelSchema.safeParse(value);
    if (parsed.success && key !== '__proto__') models[key] = parsed.data;
    else
      problems.push(
        `karigar.models "${key}" is not valid and was ignored. Fix it in settings.json.`,
      );
  }

  const roles: RoleAssignments = {};
  const rawRoles = section('roles', settings.get('roles'), problems);
  for (const role of ROLES) {
    const key = rawRoles[role];
    if (key === undefined || key === '') continue;
    if (typeof key === 'string' && Object.hasOwn(models, key)) roles[role] = key;
    else
      problems.push(
        `karigar.roles.${role} names a model that does not exist. Fix it in settings.json.`,
      );
  }

  return {
    providers,
    models,
    roles,
    safety: withDefaults(
      'safety',
      settings.get('safety'),
      DEFAULT_SAFETY,
      SAFETY_FIELDS,
      problems,
    ),
    budget: withDefaults(
      'budget',
      settings.get('budget'),
      DEFAULT_BUDGET,
      BUDGET_FIELDS,
      problems,
    ),
    problems,
  };
}

/**
 * A server address Karigar will accept. Passwords, query strings and fragments are
 * refused because settings are plain text and secrets do not belong there.
 */
export function usableBaseUrl(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl);
    const extras = url.username || url.password || url.search || url.hash;
    return /^https?:$/.test(url.protocol) && !extras;
  } catch {
    return false;
  }
}

/**
 * The name a key is stored under. It includes the server address, so a key typed
 * for one server is never sent to another when the address changes.
 */
export function secretKeyFor(profile: { id: string; baseUrl: string }): string {
  if (!usableBaseUrl(profile.baseUrl)) throw new ConfigError();
  return `karigar.apiKey:${profile.id}:${new URL(profile.baseUrl).origin}`;
}

const PRIVATE_HOST =
  /^(localhost|\[::1\]|(127|10)(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2}|\[f[cd][0-9a-f]{2}:.*\])$/;

/** True for plain http to a machine that is not on this computer or network. */
export function insecureUrl(baseUrl: string): boolean {
  try {
    const { protocol, hostname } = new URL(baseUrl);
    return protocol === 'http:' && !PRIVATE_HOST.test(hostname);
  } catch {
    return false;
  }
}
