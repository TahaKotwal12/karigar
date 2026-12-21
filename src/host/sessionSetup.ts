/**
 * What a chat and a pipeline run have in common: which model answers, which folder
 * they work in, the checkpoints of that folder and hiding the user's keys.
 */
import { ShadowGit } from '../core/checkpoints/shadowGit';
import { loadConfig, secretKeyFor, type KarigarConfig, type Role } from '../core/config';
import type { Redact } from '../core/errors';
import type { SettingsPort } from '../core/ports';
import { createConnector } from '../core/providers/connect';
import { DemoProvider } from '../core/providers/demo';
import { createRedactor, redact } from '../core/safety/redact';
import type { SessionDeps } from './sessionAgent';
import { maskKeys } from './viewSafe';

interface Choice {
  providerId: string;
  model: string;
}

export const NO_PROVIDER = {
  text: 'No AI model is set up yet.',
  fix: 'Run "Karigar: Set API Key" from the Command Palette, or turn on the setting karigar.demoMode to try a scripted demo.',
};
export const NO_FOLDER = {
  text: 'Karigar needs a folder to work in.',
  fix: 'Use File > Open Folder, then send your message again.',
};

export const isDemo = (settings: SettingsPort) => settings.get('demoMode') === true;

/** The model a role uses: its own, else the default, else the first provider's. */
export function choose(config: KarigarConfig, role: Role) {
  const key = config.roles[role] ?? config.roles.default;
  const profile = key ? config.models[key] : undefined;
  const first = config.providers.find((p) => p.defaultModel);
  const choice: Choice | undefined =
    profile ?? (first && { providerId: first.id, model: first.defaultModel });
  const provider = config.providers.find((p) => p.id === choice?.providerId);
  return choice && provider ? { provider, model: choice.model, profile } : undefined;
}

export class SetupProblem extends Error {
  constructor(readonly problem: { text: string; fix: string }) {
    super(problem.text);
  }
}

export function createSessionSetup(deps: SessionDeps) {
  let hide: Redact = redact;
  let saved: string[] = [];
  const checkpoints = new Map<string, ShadowGit>();

  const shadow = (root: string): ShadowGit => {
    const { git, fs, storage } = deps;
    const found =
      checkpoints.get(root) ??
      new ShadowGit({ git, fs, root, storage, platform: process.platform });
    checkpoints.set(root, found);
    return found;
  };

  /** So saved chats never hold a key, even one a tool happened to read. */
  async function learnKeys(config: KarigarConfig): Promise<void> {
    const keys: string[] = [];
    for (const provider of config.providers) {
      try {
        const key = await deps.secrets.get(secretKeyFor(provider));
        if (key) keys.push(key);
      } catch {
        // A provider with a broken address has no key to learn.
      }
    }
    hide = createRedactor(keys);
    saved = keys;
  }

  const connector = createConnector(deps.secrets, { logger: deps.logger });
  const connect = (pick: NonNullable<ReturnType<typeof choose>>) =>
    connector(pick.provider, { model: pick.model, caps: pick.profile?.caps });

  async function models(config: KarigarConfig) {
    if (isDemo(deps.settings)) {
      const provider = new DemoProvider(deps.demoDelayMs);
      const main = { provider, model: 'demo' };
      return { main, summarizer: main, profile: undefined, baseUrl: undefined };
    }
    const main = choose(config, 'default');
    const small = choose(config, 'summarizer');
    if (!main || !small) throw new SetupProblem(NO_PROVIDER);
    return {
      main: { provider: await connect(main), model: main.model },
      // Connected the same way: its size limits what it can summarise, and its
      // price counts towards the run's cost.
      summarizer: { provider: await connect(small), model: small.model },
      profile: main.profile,
      baseUrl: main.provider.baseUrl,
    };
  }

  /** The model a role was given in settings, or undefined to use the default one. */
  async function modelFor(config: KarigarConfig, role: Role) {
    if (isDemo(deps.settings) || !config.roles[role]) return undefined;
    const pick = choose(config, role);
    if (!pick) return undefined;
    const { profile } = pick;
    return {
      provider: await connect(pick),
      model: pick.model,
      baseUrl: pick.provider.baseUrl,
      ...(profile?.toolStrategy !== undefined && { toolStrategy: profile.toolStrategy }),
      ...(profile?.temperature !== undefined && { temperature: profile.temperature }),
      ...(profile?.maxOutput !== undefined && { maxOutput: profile.maxOutput }),
    };
  }

  /** The folder chats belong to: the open one, or the demo folder. */
  function workspaceRoot(): string | undefined {
    return deps.root() ?? (isDemo(deps.settings) ? deps.demoRoot : undefined);
  }

  async function workspace(): Promise<string> {
    const root = deps.root();
    if (root) return root;
    if (!isDemo(deps.settings)) throw new SetupProblem(NO_FOLDER);
    await deps.fs.createDirectory(deps.demoRoot);
    return deps.demoRoot;
  }

  return {
    shadow,
    learnKeys,
    models,
    modelFor,
    workspaceRoot,
    workspace,
    /** Blacks out key-shaped text and every key learned so far. */
    redact: (text: string) => hide(text),
    /** Masks only the saved keys: for what must be shown exactly. */
    mask: (text: string) => maskKeys(text, saved),
    config: () => loadConfig(deps.settings),
  };
}

export type SessionSetup = ReturnType<typeof createSessionSetup>;
