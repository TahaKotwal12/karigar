/**
 * Messages between the extension and the settings tab. Both sides check what
 * arrives. An API key may travel from the tab to the extension (when typed) and
 * never back: no message that goes to the tab has a field that could hold one.
 */
import * as z from 'zod';
import './protocol'; // sets the zod options the view needs

const text = z.string().max(2000);

const saveInput = z.strictObject({
  /** Missing means a new provider. */
  id: z.string().max(64).optional(),
  presetId: z.string().max(64),
  baseUrl: z.string().max(2000),
  defaultModel: z.string().max(200),
  /** Typed by the user. Write-only: nothing sent to the tab repeats it. */
  key: z.string().max(4096).optional(),
  removeKey: z.boolean().optional(),
});

const safetyInput = z.strictObject({
  autoApproveReads: z.boolean(),
  autoApproveWrites: z.boolean(),
  autoApproveSafeCommands: z.boolean(),
  commandTimeoutSec: z.number(),
  testPathGlobs: z.array(z.string().max(300)).max(200),
});

const budgetInput = z.strictObject({
  maxTokensPerRun: z.number(),
  maxCostUsdPerRun: z.number(),
  maxIterations: z.number(),
  maxRetriesPerTask: z.number(),
});

const ROLE_NAMES = [
  'default',
  'planner',
  'architect',
  'tester',
  'developer',
  'reviewer',
  'summarizer',
] as const;

const pluginView = z.strictObject({
  name: z.string().max(64),
  enabled: z.boolean(),
  kind: z.enum(['address', 'program']),
});

const settingsToHost = z.discriminatedUnion('type', [
  /** Opens VS Code's own menus: keys are never typed into this page for these. */
  z.strictObject({
    type: z.literal('settings_plugins'),
    action: z.enum(['add', 'manage']),
  }),
  z.strictObject({ type: z.literal('settings_load') }),
  z.strictObject({
    type: z.literal('settings_save_provider'),
    n: z.number().int(),
    input: saveInput,
  }),
  z.strictObject({
    type: z.literal('settings_remove_provider'),
    n: z.number().int(),
    id: z.string().max(64),
  }),
  z.strictObject({
    type: z.literal('settings_test'),
    n: z.number().int(),
    id: z.string().max(64),
    /** The user agreed to send to a plain-http address. */
    allowInsecure: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal('settings_save_role'),
    n: z.number().int(),
    role: z.enum(ROLE_NAMES),
    /** providerId:model, or empty for the default. */
    choice: z.string().max(300),
  }),
  z.strictObject({
    type: z.literal('settings_save_safety'),
    n: z.number().int(),
    safety: safetyInput,
  }),
  z.strictObject({
    type: z.literal('settings_save_budget'),
    n: z.number().int(),
    budget: budgetInput,
  }),
  z.strictObject({ type: z.literal('settings_export'), n: z.number().int() }),
  z.strictObject({
    type: z.literal('settings_import'),
    n: z.number().int(),
    text: z.string().max(200_000),
    /** False only checks the text and describes what would change. */
    apply: z.boolean(),
  }),
  z.strictObject({
    type: z.literal('settings_save_model'),
    n: z.number().int(),
    providerId: z.string().max(64),
    model: z.string().max(200),
    toolStrategy: z.enum(['auto', 'native', 'xml']),
    contextWindow: z.number().int().optional(),
  }),
  z.strictObject({
    type: z.literal('settings_models'),
    n: z.number().int(),
    id: z.string().max(64),
  }),
]);

const presetView = z.strictObject({
  id: z.string(),
  label: z.string(),
  baseUrl: z.string(),
  adapter: z.enum(['openai-compatible', 'anthropic', 'gemini']),
  needsKey: z.boolean(),
  freeTier: z.string().optional(),
  notes: z.string(),
  docsUrl: z.string(),
  keyUrl: z.string().optional(),
  defaultModels: z.array(z.string()),
  supportsModelList: z.boolean(),
});

const providerView = z.strictObject({
  id: z.string(),
  presetId: z.string(),
  label: z.string(),
  baseUrl: z.string(),
  adapter: z.enum(['openai-compatible', 'anthropic', 'gemini']),
  defaultModel: z.string(),
  needsKey: z.boolean(),
  /** Only whether a key is saved, never the key. */
  hasKey: z.boolean(),
  /** Plain http to a machine outside this network: testing asks first. */
  insecure: z.boolean(),
});

const modelView = z.strictObject({
  providerId: z.string(),
  model: z.string(),
  toolStrategy: z.enum(['auto', 'native', 'xml']),
  contextWindow: z.number().optional(),
});

const settingsToWebview = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('settings_plugins'),
    servers: z.array(pluginView).max(200),
  }),
  z.strictObject({
    type: z.literal('settings_general'),
    roles: z.partialRecord(z.enum(ROLE_NAMES), z.string()),
    choices: z.array(z.strictObject({ value: z.string(), label: z.string() })),
    safety: safetyInput,
    budget: budgetInput,
  }),
  z.strictObject({
    type: z.literal('settings_exported'),
    n: z.number().int(),
    text: z.string(),
  }),
  z.strictObject({
    type: z.literal('settings_imported'),
    n: z.number().int(),
    ok: z.boolean(),
    applied: z.boolean(),
    summary: z.array(text).max(200),
    message: text.optional(),
  }),
  z.strictObject({
    type: z.literal('settings_state'),
    presets: z.array(presetView),
    providers: z.array(providerView),
    models: z.array(modelView),
    problems: z.array(text),
  }),
  /** The answer to a save or remove, paired by `n`. */
  z.strictObject({
    type: z.literal('settings_done'),
    n: z.number().int(),
    ok: z.boolean(),
    message: text.optional(),
  }),
  z.strictObject({
    type: z.literal('settings_test_result'),
    n: z.number().int(),
    id: z.string(),
    ok: z.boolean(),
    message: text,
    latencyMs: z.number().optional(),
    needsConsent: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal('settings_models_result'),
    n: z.number().int(),
    id: z.string(),
    ok: z.boolean(),
    models: z.array(z.string().max(200)).max(500),
    message: text.optional(),
  }),
]);

export type SettingsToHost = z.infer<typeof settingsToHost>;
export type SettingsToWebview = z.infer<typeof settingsToWebview>;
export type SaveProviderInput = z.infer<typeof saveInput>;
export type SafetyInput = z.infer<typeof safetyInput>;
export type BudgetInput = z.infer<typeof budgetInput>;
export type ModelView = z.infer<typeof modelView>;
export type PresetView = z.infer<typeof presetView>;
export type ProviderView = z.infer<typeof providerView>;
export type PluginView = z.infer<typeof pluginView>;

export const parseSettingsToHost = (data: unknown): SettingsToHost | undefined =>
  settingsToHost.safeParse(data).data;

export const parseSettingsToWebview = (data: unknown): SettingsToWebview | undefined =>
  settingsToWebview.safeParse(data).data;
