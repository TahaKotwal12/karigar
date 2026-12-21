/**
 * Builds the real agent behind a chat from the user's settings. It is built on the
 * first message, so a setup problem can be fixed and the message sent again.
 */
import { abortable } from '../core/agent/abortable';
import { ContextManager } from '../core/agent/context';
import { loadRules } from '../core/agent/rules';
import { AgentSession } from '../core/agent/loop';
import { chatCheckpointsFor } from '../core/checkpoints/chatCheckpoints';
import { loadConfig } from '../core/config';
import { KarigarError } from '../core/errors';
import { newId } from '../core/ids';
import type { Logger } from '../core/logger';
import type {
  DiffViewerPort,
  FileSystemPort,
  CodeIndexPort,
  GitPort,
  ProblemsPort,
  SecretsPort,
  SettingsPort,
  TerminalPort,
} from '../core/ports';
import { SessionStore, type OpenSession } from '../core/storage/sessions';
import { createToolRegistry } from '../core/tools';
import { problemsTool } from '../core/tools/getProblems';
import { codeTools } from '../core/tools/codeTools';
import type { AgentEvent } from '../core/types';
import type { Agent, CreateAgent } from './controller';
import { ChatApproval } from './approval';
import { bundledPdf } from './pdfLoader';
import type { HistoryPort } from './chatHistory';
import { plugIns, type McpHub } from './mcpHub';
import { createFileSearch } from './fileSearch';
import { SetupProblem, choose, createSessionSetup, isDemo } from './sessionSetup';

export interface SessionDeps {
  settings: SettingsPort;
  secrets: SecretsPort;
  fs: FileSystemPort;
  git: GitPort;
  terminal: TerminalPort;
  /** Shows a proposed change in the editor, when the user asks. */
  viewer?: DiffViewerPort;
  /** The extension's own storage folder. */
  storage: string;
  /** The open workspace folder, if any. */
  root(): string | undefined;
  /** Used by the demo when no folder is open. */
  demoRoot: string;
  demoDelayMs?: number;
  /** Whether the user trusts the open folder (custom roles are read only if so). */
  trusted?(): boolean;
  /** Only tests set this: how paths are written. */
  platform?: NodeJS.Platform;
  log?(error: unknown): void;
  /** Gets what providers report, such as a failed request. */
  logger?: Logger;
  /** The plug-in servers the user added. */
  mcp?: McpHub;
  /** The editor's errors and warnings. */
  problems?: ProblemsPort;
  /** The editor's code engine, to find things in big projects. */
  code?: CodeIndexPort;
}

const OTHER_FOLDER = {
  text: 'That chat belongs to another folder.',
  fix: 'Open that folder first, then pick the chat again.',
};

export function modelLabel(settings: SettingsPort): string | undefined {
  if (isDemo(settings)) return 'demo';
  return choose(loadConfig(settings), 'default')?.model;
}

export function createSessionAgents(deps: SessionDeps) {
  const setup = createSessionSetup(deps);
  const { shadow, learnKeys, models, workspaceRoot, workspace } = setup;
  const store = new SessionStore(deps.fs, deps.storage, {
    redact: (text) => setup.redact(text),
    onError: deps.log,
  });
  const open = new Set<string>();
  const chatPoints = chatCheckpointsFor(shadow, deps);

  async function build(
    title: string,
    onEvent: (event: AgentEvent) => void,
    approval: ChatApproval,
    mode: 'ask' | 'act',
    resumed?: OpenSession,
  ) {
    const config = loadConfig(deps.settings);
    const { main, summarizer, profile, baseUrl } = await models(config);
    const root = await workspace();
    chatPoints(root).remind();
    await learnKeys(config);
    let saved: OpenSession | undefined = resumed;
    try {
      saved ??= await store.create({ root, mode: 'act', model: main.model, title });
      open.add(saved.id);
    } catch (error) {
      deps.log?.(error);
      onEvent({
        type: 'warning',
        message:
          'This chat could not be saved to disk. Check your free disk space and folder permissions.',
      });
    }
    const registry = createToolRegistry();
    if (deps.problems) registry.register(problemsTool(deps.problems));
    if (deps.code) codeTools(deps.code).forEach((tool) => registry.register(tool));
    const session = new AgentSession({
      ...main,
      mode,
      chat: true,
      baseUrl,
      toolStrategy: profile?.toolStrategy,
      temperature: profile?.temperature,
      maxOutput: profile?.maxOutput,
      context: new ContextManager({
        caps: (model) => main.provider.capabilities(model),
        summarizer,
      }),
      registry,
      // Not told means not trusted: the project's rules files are read only if the host says so.
      trusted: () => deps.trusted?.() ?? false,
      tools: {
        fs: deps.fs,
        root,
        platform: deps.platform,
        approval,
        onAutoRun: () => approval.noteAutoRun(),
        testGlobs: config.safety.testPathGlobs,
        terminal: deps.terminal,
        pdf: bundledPdf,
        // Read each time: the setting or an "always allow" may change mid-chat.
        commands: {
          get autoApproveSafe() {
            return approval.autoApproveSafeCommands();
          },
          timeoutSec: config.safety.commandTimeoutSec,
        },
        checkpoints: chatPoints(root),
        ...(deps.code && { code: deps.code }),
      },
      maxIterations: config.budget.maxIterations,
      budget: config.budget,
      log: saved?.log,
      resume: saved?.state,
      onEvent,
    });
    const { contextWindow } = main.provider.capabilities(main.model);
    return { session, id: saved?.id, model: main.model, contextWindow, registry };
  }

  async function close(id: string): Promise<void> {
    if (!open.delete(id)) return;
    await store.close(id).catch((error: unknown) => deps.log?.(error));
  }

  const makeAgent = (
    onEvent: (event: AgentEvent) => void,
    resumed?: OpenSession,
  ): Agent => {
    const approval = new ChatApproval({
      settings: () => {
        const { autoApproveWrites, autoApproveSafeCommands } = loadConfig(
          deps.settings,
        ).safety;
        return { writes: autoApproveWrites, safeCommands: autoApproveSafeCommands };
      },
      emit: onEvent,
      viewer: deps.viewer,
      log: deps.log,
    });
    /** Ask or Act; the chat sets it before every message. Starts as Ask: if nobody says, it cannot change anything. */
    let mode: 'ask' | 'act' = 'ask';
    let built: Awaited<ReturnType<typeof build>> | undefined;
    /** Kept, so a Stop while building does not build a second one later. */
    let building: ReturnType<typeof build> | undefined;
    const addPlugins = plugIns(deps.mcp, onEvent);
    /** Shows the message and why it cannot be answered. */
    const refuse = (input: string, text: string, fix?: string) => {
      const messageId = newId();
      onEvent({ type: 'message_start', messageId, role: 'user' });
      onEvent({ type: 'text_delta', messageId, text: input });
      onEvent({ type: 'error', userMessage: text, retryable: false, fix });
      return { refused: true };
    };
    return {
      approvals: approval,
      async run(input, signal, pictures, files) {
        try {
          if (!building) {
            building = build(input, onEvent, approval, mode, resumed);
            // A failed build is forgotten, even when Stop hid the failure.
            building.catch(() => (building = undefined));
          }
          built = await abortable(building, signal);
          // A key saved since the chat began must be hidden too.
          await abortable(learnKeys(loadConfig(deps.settings)), signal);
          if (mode === 'act') await abortable(addPlugins(built.registry), signal);
        } catch (error) {
          if (error instanceof SetupProblem) {
            return refuse(input, error.problem.text, error.problem.fix);
          }
          if (error instanceof KarigarError) return refuse(input, error.userMessage);
          throw error;
        }
        built.session.setMode(mode);
        return built.session.run(input, signal, pictures, files);
      },
      async changedSince(checkpointId) {
        return chatPoints(await workspace()).changedSince(checkpointId);
      },
      async restore(checkpointId, signal) {
        const restorable = chatPoints(await workspace());
        return restorable.restore(checkpointId, { approval, signal });
      },
      setMode(next) {
        mode = next;
        built?.session.setMode(next);
      },
      // The chat keeps the model it started with, whatever the settings say now.
      model: () => built?.model,
      contextWindow: () => built?.contextWindow,
      sessionId: () => built?.id ?? resumed?.id,
      async close() {
        approval.dispose();
        // Waits for a build still going, so its log is closed too.
        const made = await building?.catch(() => undefined);
        const id = made?.id ?? resumed?.id;
        if (id) await close(id);
      },
    };
  };

  const create: CreateAgent = (onEvent) => makeAgent(onEvent);

  /** The saved chats of the open folder. */
  const history: HistoryPort = {
    async list() {
      const root = workspaceRoot();
      if (!root) return [];
      const all = await store.list();
      return all
        .filter((meta) => meta.root === root)
        .map(({ id, title, updatedAt }) => ({
          id,
          title: title || 'Untitled chat',
          updatedAt,
        }));
    },
    async remove(id) {
      const meta = (await store.list()).find((m) => m.id === id);
      // Only chats of the open folder can be deleted from here.
      if (!meta || meta.root !== workspaceRoot()) throw new SetupProblem(OTHER_FOLDER);
      await store.delete(id);
      open.delete(id);
    },
    async open(id) {
      const meta = (await store.list()).find((m) => m.id === id);
      if (!meta || meta.root !== workspaceRoot()) throw new SetupProblem(OTHER_FOLDER);
      const events = await store.events(id);
      const opened = await store.open(id);
      open.add(id);
      return {
        events,
        interrupted: opened.state.interrupted,
        createAgent: (onEvent) => makeAgent(onEvent, opened),
        close: () => close(id),
      };
    },
  };

  /** The newest saved chat of the open folder, for a debug bundle. */
  async function lastChat() {
    const root = workspaceRoot();
    const meta = (await store.list()).find((m) => m.root === root);
    return meta && store.events(meta.id);
  }

  /** The project rules in use, as plain words (for /rules). */
  async function rules(): Promise<string> {
    const root = workspaceRoot();
    if (!root) return 'No folder is open, so there are no project rules.';
    if (!(deps.trusted?.() ?? false)) {
      return 'This folder is not trusted, so its rules files are not read. Trust the folder to use them.';
    }
    const found = await loadRules(deps.fs, root, deps.platform);
    const notes = found.warnings.map((w) => `- ${w}`).join('\n');
    if (found.files.length === 0) {
      const none =
        'No rules file was found. Add a KARIGAR.md (or AGENTS.md, CLAUDE.md, .karigarrules) to the folder to give Karigar standing instructions.';
      return notes ? `${none}\n\n${notes}` : none;
    }
    // Hide keys first: a cut in the middle of one would leave a piece that no pattern knows.
    const clean = setup.redact(found.text);
    const shown = clean.length > 3000 ? `${clean.slice(0, 3000)}\n… (cut short)` : clean;
    return `Rules in use, from ${found.files.join(', ')}:\n\n${shown}${notes ? `\n\n${notes}` : ''}`;
  }

  return {
    rules,
    lastChat,
    /** What a pipeline run shares with the chat: models, folder, checkpoints, keys. */
    setup,
    create,
    history,
    files: createFileSearch({ ...deps, root: workspaceRoot }),
    /** Blacks out key-shaped text and every saved key. */
    redact: (text: string) => setup.redact(text),
    mask: (text: string) => setup.mask(text),
    async dispose(): Promise<void> {
      await Promise.all([...open].map(close));
    },
  };
}
