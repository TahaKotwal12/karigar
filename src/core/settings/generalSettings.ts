/**
 * Roles, safety and budget settings for the settings tab. Every value is checked
 * here, and the saved object keeps any field the user typed by hand.
 */
import {
  ROLES,
  loadConfig,
  type BudgetSettings,
  type Role,
  type SafetySettings,
} from '../config';
import type { SettingsPort } from '../ports';
import type { Outcome } from './providerSettings';

export interface ChoiceView {
  /** providerId + ":" + model. Provider ids never contain a colon. */
  value: string;
  label: string;
}

export interface GeneralView {
  /** The model each role uses; '' means "use the default". */
  roles: Record<Role, string>;
  choices: ChoiceView[];
  safety: SafetySettings;
  budget: BudgetSettings;
}

const CONTROL = /\p{Cc}/u;
const fail = (message: string): { ok: false; message: string } => ({
  ok: false,
  message,
});

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function checkSafety(input: SafetySettings): string | undefined {
  const flags = [
    input.autoApproveReads,
    input.autoApproveWrites,
    input.autoApproveSafeCommands,
  ];
  if (flags.some((flag) => typeof flag !== 'boolean'))
    return 'The approval switches must be on or off.';
  const t = input.commandTimeoutSec;
  if (!Number.isInteger(t) || t < 1 || t > 3600) {
    return 'The command time limit is a whole number of seconds, from 1 to 3600.';
  }
  const globs = input.testPathGlobs;
  if (!Array.isArray(globs) || globs.length > 100)
    return 'Use at most 100 test path patterns.';
  for (const glob of globs) {
    if (
      typeof glob !== 'string' ||
      !glob.trim() ||
      glob.length > 200 ||
      CONTROL.test(glob)
    ) {
      return 'Each test path pattern must be 1 to 200 characters on one line.';
    }
  }
  return undefined;
}

export function checkBudget(input: BudgetSettings): string | undefined {
  const whole = (n: number, min: number, max: number) =>
    Number.isInteger(n) && n >= min && n <= max;
  if (!whole(input.maxTokensPerRun, 0, 1_000_000_000)) {
    return 'Tokens per run: a whole number, 0 for no limit.';
  }
  const cost = input.maxCostUsdPerRun;
  if (
    typeof cost !== 'number' ||
    !Number.isFinite(cost) ||
    cost < 0 ||
    cost > 1_000_000
  ) {
    return 'Cost per run: a number of dollars, 0 for no limit.';
  }
  if (!whole(input.maxIterations, 1, 1000))
    return 'Steps per run: a whole number from 1 to 1000.';
  if (!whole(input.maxRetriesPerTask, 0, 20))
    return 'Retries per task: a whole number from 0 to 20.';
  return undefined;
}

export function createGeneralSettings(deps: { settings: SettingsPort }) {
  const { settings } = deps;

  function view(): GeneralView {
    const config = loadConfig(settings);
    const choices = new Map<string, string>();
    const add = (providerId: string, model: string) => {
      if (model) choices.set(`${providerId}:${model}`, `${model} (${providerId})`);
    };
    for (const provider of config.providers) add(provider.id, provider.defaultModel);
    for (const entry of Object.values(config.models)) {
      if (config.providers.some((p) => p.id === entry.providerId)) {
        add(entry.providerId, entry.model);
      }
    }
    const roles = {} as Record<Role, string>;
    for (const role of ROLES) {
      const key = config.roles[role];
      const entry = key ? config.models[key] : undefined;
      roles[role] = entry ? `${entry.providerId}:${entry.model}` : '';
    }
    return {
      roles,
      choices: [...choices].map(([value, label]) => ({ value, label })),
      safety: config.safety,
      budget: config.budget,
    };
  }

  /** The saved object as typed, or undefined when it is not an object (never overwrite it). */
  function raw(key: string): Record<string, unknown> | undefined {
    const value = settings.get(key);
    if (value === undefined) return {};
    return isObject(value) ? value : undefined;
  }

  /** Makes a role use a model ('' = the default). Creates the model entry if needed. */
  async function saveRole(role: string, choice: string): Promise<Outcome> {
    if (!(ROLES as readonly string[]).includes(role))
      return fail('That role does not exist. Close and reopen Karigar Settings.');
    const roles = raw('roles');
    const models = raw('models');
    if (!roles || !models)
      return fail(
        'karigar.roles or karigar.models is not an object, so Karigar will not overwrite it. Fix it in settings.json.',
      );
    if (choice === '') {
      await settings.update(
        'roles',
        Object.fromEntries(Object.entries(roles).filter(([name]) => name !== role)),
      );
      return { ok: true };
    }
    const colon = choice.indexOf(':');
    const providerId = choice.slice(0, colon);
    const model = choice.slice(colon + 1);
    const config = loadConfig(settings);
    if (colon < 1 || !model || !config.providers.some((p) => p.id === providerId)) {
      return fail('Pick one of the listed models.');
    }
    const found = Object.entries(config.models).find(
      ([, m]) => m.providerId === providerId && m.model === model,
    );
    const key = found?.[0] ?? choice;
    if (!found) {
      await settings.update('models', {
        ...models,
        [key]: { providerId, model, toolStrategy: 'auto', caps: {} },
      });
    }
    await settings.update('roles', { ...roles, [role]: key });
    return { ok: true };
  }

  async function saveSafety(input: SafetySettings): Promise<Outcome> {
    const problem = checkSafety(input);
    if (problem) return fail(problem);
    const saved = raw('safety');
    if (!saved)
      return fail(
        'karigar.safety is not an object, so Karigar will not overwrite it. Fix it in settings.json.',
      );
    await settings.update('safety', {
      ...saved,
      autoApproveReads: input.autoApproveReads,
      autoApproveWrites: input.autoApproveWrites,
      autoApproveSafeCommands: input.autoApproveSafeCommands,
      commandTimeoutSec: input.commandTimeoutSec,
      testPathGlobs: input.testPathGlobs.map((g) => g.trim()),
    });
    return { ok: true };
  }

  async function saveBudget(input: BudgetSettings): Promise<Outcome> {
    const problem = checkBudget(input);
    if (problem) return fail(problem);
    const saved = raw('budget');
    if (!saved)
      return fail(
        'karigar.budget is not an object, so Karigar will not overwrite it. Fix it in settings.json.',
      );
    await settings.update('budget', {
      ...saved,
      maxTokensPerRun: input.maxTokensPerRun,
      maxCostUsdPerRun: input.maxCostUsdPerRun,
      maxIterations: input.maxIterations,
      maxRetriesPerTask: input.maxRetriesPerTask,
    });
    return { ok: true };
  }

  return { generalView: view, saveRole, saveSafety, saveBudget };
}

export type GeneralSettings = ReturnType<typeof createGeneralSettings>;
