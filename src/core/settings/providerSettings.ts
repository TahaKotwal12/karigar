/**
 * What the settings tab needs from the extension, with no VS Code in it.
 * Keys are write-only: they go into the secret store and are never returned,
 * only "is one saved?" (like a locked mailbox with a slot: you can post, not peek).
 */
import {
  insecureUrl,
  loadConfig,
  parseProviderProfile,
  secretKeyFor,
  usableBaseUrl,
  type ProviderProfile,
} from '../config';
import { AuthError, KarigarError, ProviderError } from '../errors';
import type { ClockPort, SecretsPort, SettingsPort } from '../ports';
import { createProvider } from '../providers/factory';
import { PRESETS } from '../providers/presets';
import type { LLMProvider } from '../providers/types';

export interface PresetView {
  id: string;
  label: string;
  baseUrl: string;
  adapter: ProviderProfile['adapter'];
  needsKey: boolean;
  freeTier?: string;
  notes: string;
  docsUrl: string;
  keyUrl?: string;
  defaultModels: string[];
  supportsModelList: boolean;
}

export interface ProviderView {
  id: string;
  presetId: string;
  label: string;
  baseUrl: string;
  adapter: ProviderProfile['adapter'];
  defaultModel: string;
  needsKey: boolean;
  hasKey: boolean;
  insecure: boolean;
}

export interface ModelView {
  providerId: string;
  model: string;
  toolStrategy: 'auto' | 'native' | 'xml';
  contextWindow?: number;
}

export interface SettingsView {
  presets: PresetView[];
  providers: ProviderView[];
  models: ModelView[];
  problems: string[];
}

export interface ModelOverrideInput {
  providerId: string;
  model: string;
  toolStrategy: 'auto' | 'native' | 'xml';
  /** Empty means: use what the provider reports. */
  contextWindow?: number;
}

export interface SaveProviderInput {
  id?: string;
  presetId: string;
  baseUrl: string;
  defaultModel: string;
  key?: string;
  removeKey?: boolean;
}

export type Outcome = { ok: true } | { ok: false; message: string };
export type TestOutcome =
  | { ok: true; message: string; latencyMs: number }
  | { ok: false; message: string; latencyMs?: number; needsConsent?: boolean };
export type ModelsOutcome =
  { ok: true; models: string[] } | { ok: false; message: string };

export interface ProviderSettingsDeps {
  settings: SettingsPort;
  secrets: SecretsPort;
  clock: Pick<ClockPort, 'now'>;
  /** Tests plug in a fake here, so nothing real is called. */
  connect?: (profile: ProviderProfile) => Promise<LLMProvider>;
}

const MAX_MODELS = 500;
const CONTROL = /[\p{Cc}]/u;
const WHITESPACE = /\s/;

/** The secret's name, or undefined when a hand-edited address is unusable. */
const keyName = (profile: { id: string; baseUrl: string }): string | undefined =>
  usableBaseUrl(profile.baseUrl) ? secretKeyFor(profile) : undefined;

const fail = (message: string): { ok: false; message: string } => ({
  ok: false,
  message,
});

export function createProviderSettings(deps: ProviderSettingsDeps) {
  const { settings, secrets, clock } = deps;
  const connect = deps.connect ?? ((profile) => createProvider(profile, secrets));

  const presetOf = (profile: ProviderProfile) =>
    PRESETS.find((p) => p.id === profile.presetId && p.adapter === profile.adapter);
  const needsKey = (profile: ProviderProfile) => presetOf(profile)?.authStyle !== 'none';
  const find = (id: string) => loadConfig(settings).providers.find((p) => p.id === id);

  const hasKey = async (profile: ProviderProfile): Promise<boolean> => {
    const name = keyName(profile);
    return name !== undefined && Boolean(await secrets.get(name));
  };

  /** The saved list exactly as typed; refuses when it is not a list (we would destroy it). */
  function rawList(): unknown[] | undefined {
    const value = settings.get('providers');
    if (value === undefined) return [];
    return Array.isArray(value) ? value : undefined;
  }

  async function view(): Promise<SettingsView> {
    const config = loadConfig(settings);
    const providers: ProviderView[] = [];
    for (const profile of config.providers) {
      providers.push({
        id: profile.id,
        presetId: profile.presetId,
        label: PRESETS.find((p) => p.id === profile.presetId)?.label ?? profile.id,
        baseUrl: profile.baseUrl,
        adapter: profile.adapter,
        defaultModel: profile.defaultModel,
        needsKey: needsKey(profile),
        hasKey: await hasKey(profile),
        insecure: insecureUrl(profile.baseUrl),
      });
    }
    return {
      presets: PRESETS.map((p) => ({
        id: p.id,
        label: p.label,
        baseUrl: p.baseUrl,
        adapter: p.adapter,
        needsKey: p.authStyle !== 'none',
        ...(p.freeTier && { freeTier: p.freeTier }),
        notes: p.notes,
        docsUrl: p.docsUrl,
        ...(p.keyUrl && { keyUrl: p.keyUrl }),
        defaultModels: p.defaultModels,
        supportsModelList: p.supportsModelList,
      })),
      providers,
      models: Object.values(config.models).map((m) => ({
        providerId: m.providerId,
        model: m.model,
        toolStrategy: m.toolStrategy,
        ...(m.caps.contextWindow !== undefined && {
          contextWindow: m.caps.contextWindow,
        }),
      })),
      problems: config.problems.filter(
        (p) => p.startsWith('karigar.providers') || p.startsWith('karigar.models'),
      ),
    };
  }

  function freeId(base: string, taken: ProviderProfile[]): string {
    const ids = new Set(taken.map((p) => p.id));
    let candidate = base;
    for (let n = 2; ids.has(candidate); n++) candidate = `${base}-${n}`;
    return candidate;
  }

  async function saveProvider(input: SaveProviderInput): Promise<Outcome> {
    const preset = PRESETS.find((p) => p.id === input.presetId);
    if (!preset) return fail('Choose one of the listed providers.');
    const baseUrl = input.baseUrl.trim();
    if (!usableBaseUrl(baseUrl) || baseUrl.includes('YOUR-')) {
      return fail(
        'The address must start with http:// or https:// and contain no password, "?" or "#". Put your own details in place of any YOUR-... part.',
      );
    }
    const model = input.defaultModel.trim();
    if (model.length > 200 || CONTROL.test(model))
      return fail('That model name is not valid. Copy it from your provider.');
    const key = input.key?.trim();
    if (key !== undefined && key !== '' && (WHITESPACE.test(key) || CONTROL.test(key))) {
      return fail('A key has no spaces or line breaks. Paste it again.');
    }
    const list = rawList();
    if (!list) {
      return fail(
        'karigar.providers is not a list, so Karigar will not overwrite it. Fix it in settings.json.',
      );
    }
    const config = loadConfig(settings);
    const existing = input.id
      ? config.providers.find((p) => p.id === input.id)
      : undefined;
    if (input.id && !existing)
      return fail('That provider no longer exists. Close and reopen Karigar Settings.');

    const raw = existing
      ? list.find((item) => parseProviderProfile(item)?.id === existing.id)
      : undefined;
    // Fields the form does not show are kept exactly as the user typed them.
    const entry = {
      ...(typeof raw === 'object' && raw !== null ? raw : {}),
      id: existing?.id ?? freeId(preset.id, config.providers),
      presetId: preset.id,
      baseUrl,
      // A hand-typed connector is kept while the same preset stays chosen.
      adapter: existing?.presetId === preset.id ? existing.adapter : preset.adapter,
      defaultModel: model,
    };
    const next = parseProviderProfile(entry);
    if (!next)
      return fail(
        'Those settings are not valid. Close and reopen Karigar Settings, then try again.',
      );

    const written = existing
      ? list.map((raw) => (parseProviderProfile(raw)?.id === existing.id ? entry : raw))
      : [...list, entry];
    await settings.update('providers', written);

    // A key belongs to one address: when it changes, the old key is removed.
    const oldName = existing && keyName(existing);
    if (oldName && oldName !== secretKeyFor(next)) await secrets.delete(oldName);
    if (input.removeKey) await secrets.delete(secretKeyFor(next));
    if (key) await secrets.store(secretKeyFor(next), key);
    return { ok: true };
  }

  async function removeProvider(id: string): Promise<Outcome> {
    const list = rawList();
    if (!list)
      return fail(
        'karigar.providers is not a list, so Karigar will not overwrite it. Fix it in settings.json.',
      );
    const existing = find(id);
    if (!existing)
      return fail('That provider no longer exists. Close and reopen Karigar Settings.');
    await settings.update(
      'providers',
      list.filter((raw) => parseProviderProfile(raw)?.id !== id),
    );
    const name = keyName(existing);
    if (name) await secrets.delete(name);
    return { ok: true };
  }

  function explain(
    profile: ProviderProfile,
    error: KarigarError,
    keySaved: boolean,
  ): string {
    let hint = '';
    if (error instanceof ProviderError && error.status === 404) {
      hint = ' Check the model name and the address.';
    } else if (error instanceof AuthError && !keySaved && needsKey(profile)) {
      hint = ' No key is saved for this address. Paste one and save.';
    }
    return `${profile.id} did not work. ${error.userMessage}${hint}`;
  }

  async function testConnection(
    id: string,
    options: { allowInsecure?: boolean; signal?: AbortSignal } = {},
  ): Promise<TestOutcome> {
    const profile = find(id);
    if (!profile)
      return fail('That provider no longer exists. Close and reopen Karigar Settings.');
    if (insecureUrl(profile.baseUrl) && !options.allowInsecure) {
      return {
        ok: false,
        needsConsent: true,
        message:
          'This address is not encrypted (http), so others on the way could read your key and code. Test anyway only if you trust the network.',
      };
    }
    const started = clock.now();
    try {
      const provider = await connect(profile);
      const result = await provider.testConnection(options.signal);
      const latencyMs = Math.max(0, clock.now() - started);
      if (result.ok) {
        return {
          ok: true,
          latencyMs,
          message: `${profile.id} works. It answered in ${latencyMs} ms.`,
        };
      }
      return {
        ok: false,
        latencyMs,
        message: explain(profile, result.error, await hasKey(profile)),
      };
    } catch (error) {
      const message =
        error instanceof KarigarError
          ? error.userMessage
          : 'Something went wrong while testing. Try again.';
      return fail(`${profile.id} did not work. ${message}`);
    }
  }

  async function listModels(id: string, signal?: AbortSignal): Promise<ModelsOutcome> {
    const profile = find(id);
    if (!profile)
      return fail('That provider no longer exists. Close and reopen Karigar Settings.');
    if (insecureUrl(profile.baseUrl)) {
      return fail(
        'Its address is not encrypted (http), so Karigar does not read the model list. Type the name.',
      );
    }
    try {
      const provider = await connect(profile);
      if (!provider.listModels)
        return fail('This provider cannot list models. Type the name.');
      const found = await provider.listModels(signal);
      const models = [...new Set(found.map((m) => m.id))]
        .filter((m) => m.length > 0 && m.length <= 200 && !CONTROL.test(m))
        .sort()
        .slice(0, MAX_MODELS);
      if (!models.length) return fail('The provider listed no models. Type the name.');
      return { ok: true, models };
    } catch (error) {
      return fail(
        error instanceof KarigarError
          ? error.userMessage
          : 'The model list could not be read. Type the name instead.',
      );
    }
  }

  /** The saved models as typed, or undefined when it is not an object (never overwrite it). */
  function rawModels(): Record<string, unknown> | undefined {
    const value = settings.get('models');
    if (value === undefined) return {};
    const plain = typeof value === 'object' && value !== null && !Array.isArray(value);
    return plain ? (value as Record<string, unknown>) : undefined;
  }

  /** Sets how Karigar treats one model (tool mode, context size). Other fields stay as typed. */
  async function saveModelOverride(input: ModelOverrideInput): Promise<Outcome> {
    const provider = find(input.providerId);
    if (!provider)
      return fail('That provider no longer exists. Close and reopen Karigar Settings.');
    const model = input.model.trim();
    if (!model || model.length > 200 || CONTROL.test(model)) {
      return fail('Type the model name first.');
    }
    if (!['auto', 'native', 'xml'].includes(input.toolStrategy)) {
      return fail('Choose auto, native or xml.');
    }
    const { contextWindow } = input;
    if (
      contextWindow !== undefined &&
      (!Number.isInteger(contextWindow) ||
        contextWindow < 1000 ||
        contextWindow > 10_000_000)
    ) {
      return fail('The context window is a whole number of tokens, from 1000 up.');
    }
    const all = rawModels();
    if (!all)
      return fail(
        'karigar.models is not an object, so Karigar will not overwrite it. Fix it in settings.json.',
      );
    const config = loadConfig(settings);
    const found = Object.entries(config.models).find(
      ([, m]) => m.providerId === provider.id && m.model === model,
    );
    const key = found?.[0] ?? `${provider.id}:${model}`;
    const previous = all[key];
    const base = typeof previous === 'object' && previous !== null ? previous : {};
    const caps: Record<string, unknown> = {
      ...((base as { caps?: Record<string, unknown> }).caps ?? {}),
    };
    if (contextWindow === undefined) delete caps.contextWindow;
    else caps.contextWindow = contextWindow;
    await settings.update('models', {
      ...all,
      [key]: {
        ...base,
        providerId: provider.id,
        model,
        toolStrategy: input.toolStrategy,
        caps,
      },
    });
    return { ok: true };
  }

  return {
    view,
    saveProvider,
    removeProvider,
    testConnection,
    listModels,
    saveModelOverride,
  };
}

export type ProviderSettings = ReturnType<typeof createProviderSettings>;
