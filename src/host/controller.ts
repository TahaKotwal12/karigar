/**
 * Owns the agent of the open chat. It checks what the view sends and turns the
 * agent's events into what the view shows.
 */
import { abortable } from '../core/agent/abortable';
import { isCheckpointFailure } from '../core/checkpoints/shadowGit';
import { AbortedError, KarigarError } from '../core/errors';
import { newId } from '../core/ids';
import { recommendMode, resolveMode, type ChatMode } from '../core/modes';
import { ChatUndo, undoneText } from './chatUndo';
import type { HeldPictures } from '../../webview/src/protocol';
import { readPictures, type SentPicture } from './sentPictures';
import type { ImageBlock } from '../core/images';
import type { AttachedFile } from '../core/documents/attach';
import type { PdfPort } from '../core/ports';
import { readFiles, type SentFile } from './sentFiles';
import { contextOf } from './contextMeter';
import { redact } from '../core/safety/redact';
import { parseSlash, type SlashContext, type SlashRegistry } from '../core/slash';
import type { AgentEvent, ApprovalCard } from '../core/types';
import { StreamedText } from './streamedText';
import { viewCard } from './viewSafe';
import type { ApprovalSummary, Choice } from './approval';
import type { HistoryPort, OpenedChat } from './chatHistory';
import {
  parseToHost,
  type Item,
  type Status,
  type ToHost,
  type ToWebview,
} from '../../webview/src/protocol';
import { applyUpdate } from '../../webview/src/state/transcript';

/** What the chat needs from the approval adapter. */
export interface ApprovalControls {
  decide(id: string, choice: Choice): void;
  viewDiff(id: string): Promise<void>;
  summary(): ApprovalSummary;
}

/** The part of AgentSession the chat needs. */
export interface Agent {
  run(
    input: string,
    signal: AbortSignal,
    pictures?: ImageBlock[],
    files?: AttachedFile[],
  ): Promise<unknown>;
  close?(): Promise<void>;
  readonly approvals?: ApprovalControls;
  /** The model this agent is tied to, once it has one. */
  model?(): string | undefined;
  /** How many tokens that model can keep in mind. */
  contextWindow?(): number | undefined;
  /** The saved chat this agent writes to, once it has one. */
  sessionId?(): string | undefined;
  /** Ask or Act, from the next message on. */
  setMode?(mode: 'ask' | 'act'): void;
  /** Puts the folder back to a restore point, asking before it deletes anything. */
  restore?(checkpointId: string, signal: AbortSignal): Promise<{ kept: string[] }>;
  /** Whether any file differs from a restore point. */
  changedSince?(checkpointId: string): Promise<boolean | 'unknown'>;
}

export type CreateAgent = (onEvent: (event: AgentEvent) => void) => Agent;

export interface ControllerOptions {
  /** Opens the system's voice typing; false when it cannot. */
  dictate?(): Promise<boolean>;
  /** To read attached PDF files. */
  pdf?: PdfPort;
  /** Masks only the saved keys, for approval cards. */
  mask?(text: string): string;
  /** True while a pipeline run works in the folder: no undo then. */
  pipelineBusy?(): boolean;
  log?(error: unknown): void;
  /** Told about everything that happens now (not replays), for the log. */
  note?(event: AgentEvent): void;
  /** The name of the model a new message would go to. */
  model?(): string | undefined;
  redact?(text: string): string;
  /** Called when a card waits for the user, in case the chat is out of sight. */
  needsUser?(): void;
  /** Names for the @file menu. */
  files?(query: string): Promise<string[]>;
  /** The saved chats. */
  history?: HistoryPort;
  /** Opens the settings tab. */
  openSettings?(): void;
  openPlugins?(): void;
  /** Slash commands. Without it, text starting with "/" goes to the agent as it is. */
  slash?: { registry: SlashRegistry; rules(): Promise<string> };
  /** Whether the user trusts this workspace. Without it, everything is allowed. */
  trusted?(): boolean;
}

type Tool = Extract<Item, { kind: 'tool' }>;

const BUSY = 'Karigar is still working. Press Stop first.';
const NO_MICROPHONE =
  'Voice typing could not be opened. Click in the box, press the Windows key and H, then speak.';
const UNDO_BUSY =
  'A pipeline run is working in this folder. Wait for it, or stop it, then undo.';
const UNDO_FAILED =
  'The last changes could not be undone. Your files were not removed; check them before trying again.';
const CRASHED = 'Something went wrong inside Karigar. Start a new chat and try again.';
const RETRY = 'Send your message again in a moment.';
const CHECK =
  'Try again. If it keeps happening, run "Karigar: Test Provider Connection" to check your model.';
const INTERRUPTED =
  'This chat was cut off last time. A command or file change it was doing may be half done. Check your files before repeating it.';
const OPEN_FAILED = 'That chat could not be opened.';
const BUSY_OPEN = 'Stop the current run before opening another chat.';
const DELETE_FAILED =
  'That chat could not be deleted. Close other windows using this folder and try again.';
const BUSY_MODE =
  'Karigar is still working. Press Stop before switching between Ask and Act.';
const UNTRUSTED = {
  text: 'This folder is not trusted, so only Ask mode works here.',
  fix: 'Trust the folder (the banner at the top of VS Code) to use Act and Pipeline.',
};
const CUT = '\n… (cut short)';
const TARGETS = ['path', 'command', 'regex', 'query', 'pattern'];
const MAX_TARGET = 200;
const MAX_RESULT = 4000;

function targetOf(input: unknown): string | undefined {
  const fields = (input ?? {}) as Record<string, unknown>;
  const value = TARGETS.map((key) => fields[key]).find((v) => typeof v === 'string');
  return typeof value === 'string' ? value : undefined;
}

export class ChatController {
  items: Item[] = [];
  private agent: Agent;
  private running?: AbortController;
  /** Runs that have not really ended yet, also those of an earlier chat. */
  private unfinished?: Promise<unknown>;
  private post: (message: ToWebview) => void = () => {};
  /** Goes up with each new chat, so a stopped one cannot write into it. */
  private chat = 0;
  /** True while a saved chat is being shown again. */
  private replaying = false;
  /** The line on screen about a pause for the provider. */
  private pauseId?: string;
  private usage: Status['usage'];
  private context: Status['context'];
  private waiting = false;
  /** Who is writing each message that has no words on screen yet. */
  private readonly roles = new Map<string, 'user' | 'assistant'>();
  /** Each reply as the model sent it, to be checked for keys as a whole. */
  private readonly streamed = new StreamedText();
  /** A model's call ids can repeat, so each card gets its own. */
  private readonly cards = new Map<string, string>();
  /** The last choice between Ask and Act, and whether the Pipeline view is chosen. */
  private chatMode: 'ask' | 'act' = 'act';
  private pipelineOn = false;
  private readonly undoable = new ChatUndo();
  /** Pictures waiting in the message box, in memory only. */
  private held: HeldPictures = [];
  private restoring: AbortController | undefined;
  /** True once the page has said it can receive. */
  private pageReady = false;
  /** Text from the editor, waiting for the page. */
  private waitingText: string[] = [];

  /** True while "Undo last changes" is putting files back. */
  get undoing(): boolean {
    return this.restoring !== undefined && this.restoring === this.running;
  }

  constructor(
    private readonly createAgent: CreateAgent,
    private readonly options: ControllerOptions = {},
  ) {
    this.agent = this.start();
  }

  /** Returns a function that detaches this view. */
  attach(post: (message: ToWebview) => void): () => void {
    this.post = post;
    return () => {
      this.pageReady = false;
      if (this.post === post) this.post = () => {};
    };
  }

  /** `data` comes from the view and is not trusted. */
  receive(data: unknown): void {
    const message = parseToHost(data);
    if (!message) return;
    if (message.type === 'send') {
      void this.send(message.text, false, message.images, message.files);
    } else if (message.type === 'stop') this.stop();
    else if (message.type === 'voice_typing') void this.dictate();
    else if (message.type === 'hold_pictures') this.held = message.images;
    else if (message.type === 'undo') void this.undo();
    else if (message.type === 'decide') this.decide(message);
    else if (message.type === 'view_diff')
      void this.agent.approvals?.viewDiff(message.id);
    else if (message.type === 'new_chat') this.newChat();
    else if (message.type === 'open_settings') this.options.openSettings?.();
    else if (message.type === 'open_plugins') this.options.openPlugins?.();
    else if (message.type === 'search_files') void this.search(message.n, message.query);
    else if (message.type === 'set_mode') void this.setMode(message.mode);
    else if (message.type === 'suggest_mode') this.suggest(message.n, message.text);
    else if (message.type === 'history') void this.sendHistory();
    else if (message.type === 'open_session') void this.openSession(message.id);
    else if (message.type === 'delete_session') void this.deleteSession(message.id);
    else {
      this.showAll();
      if (this.held.length) this.post({ type: 'held_pictures', images: this.held });
      this.pageReady = true;
      this.waitingText.splice(0).forEach((text) => this.compose(text));
    }
  }

  /** A hidden view drops its page; it says "ready" again when it is back. */
  pageGone(): void {
    this.pageReady = false;
  }

  get busy(): boolean {
    return this.running !== undefined;
  }

  /** Puts text from the editor in the message box. */
  compose(text: string): void {
    // The box is not on the Pipeline screen.
    if (this.pipelineOn) this.setMode(this.chatMode);
    if (this.pageReady) this.post({ type: 'compose', text });
    else this.waitingText.push(text);
  }

  /** Sends a request in Act mode. False, with the reason shown, if Act is not allowed. */
  ask(text: string): boolean {
    if (!this.setMode('act')) return false;
    void this.send(text, true);
    return true;
  }

  private async dictate(): Promise<void> {
    if (await this.options.dictate?.()) return;
    this.notice('warning', NO_MICROPHONE);
  }

  stop(): void {
    this.running?.abort();
  }

  private isTrusted(): boolean {
    return this.options.trusted?.() ?? true;
  }

  /** The mode in force. An untrusted folder always means Ask. */
  get mode(): ChatMode {
    if (!this.isTrusted()) return 'ask';
    return this.pipelineOn ? 'pipeline' : this.chatMode;
  }

  /** What the single agent may do: never more than the folder's trust allows. */
  private agentMode(): 'ask' | 'act' {
    return this.isTrusted() ? this.chatMode : 'ask';
  }

  /** The user (or the status bar, or a slash command) picks a mode. */
  setMode(wanted: ChatMode): boolean {
    const { mode, downgraded } = resolveMode(wanted, this.isTrusted());
    if (downgraded) {
      this.notice('warning', UNTRUSTED.text, UNTRUSTED.fix);
    } else if (mode !== 'pipeline' && mode !== this.chatMode && this.running) {
      this.notice('warning', BUSY_MODE);
    } else if (mode === 'pipeline') {
      this.pipelineOn = true;
    } else {
      this.pipelineOn = false;
      this.chatMode = mode;
      this.agent.setMode?.(this.agentMode());
    }
    this.showStatus();
    this.modeListener();
    return this.mode === wanted;
  }

  private modeListener: () => void = () => {};

  /** Called whenever the mode in force may have changed (for the status bar). */
  onStatus(listener: () => void): void {
    this.modeListener = listener;
  }

  /** The folder was trusted (or not) since the last look: show and enforce it. */
  refreshTrust(): void {
    if (!this.running) this.agent.setMode?.(this.agentMode());
    this.showStatus();
    this.modeListener();
  }

  /** Would the Pipeline suit what is being typed? Only a hint. */
  private suggest(n: number, text: string): void {
    const useful = this.mode !== 'pipeline' && this.isTrusted();
    const { reason } = useful ? recommendMode(text) : { reason: '' };
    this.post({ type: 'mode_hint', n, ...(reason && { reason }) });
  }

  /** Resolves when every run has really ended. */
  async idle(): Promise<void> {
    await this.unfinished;
  }

  private hide(text: string): string {
    return (this.options.redact ?? redact)(text);
  }

  newChat(): void {
    this.begin();
    this.agent = this.start();
    this.showAll();
  }

  /** Ends the open chat, ready for another one. */
  private begin(): void {
    this.stop();
    this.running = undefined;
    this.chat++;
    const old = this.agent;
    const close = () =>
      old.close?.().catch((error: unknown) => this.options.log?.(error));
    void (this.unfinished ?? Promise.resolve()).then(close);
    this.items = [];
    this.usage = undefined;
    this.context = undefined;
    this.undoable.clear();
    this.waiting = false;
    this.roles.clear();
    this.streamed.clear();
    this.cards.clear();
  }

  private async search(n: number, query: string): Promise<void> {
    try {
      const files = (await this.options.files?.(query)) ?? [];
      // A name the view would refuse must not make it drop the whole answer.
      const fit = files.filter((name) => name.length <= 500).slice(0, 50);
      this.post({ type: 'files', n, files: fit });
    } catch (error) {
      this.options.log?.(error);
      this.post({ type: 'files', n, files: [], failed: true });
    }
  }

  private async sendHistory(note?: string): Promise<void> {
    try {
      const sessions = (await this.options.history?.list()) ?? [];
      this.post({ type: 'sessions', sessions, ...(note && { note }) });
    } catch (error) {
      this.options.log?.(error);
      this.post({ type: 'sessions', sessions: [], failed: true });
    }
  }

  private async openSession(id: string): Promise<void> {
    const { history } = this.options;
    if (!history) return;
    // The list is on screen, so the answer goes there.
    if (this.running) return this.sendHistory(BUSY_OPEN);
    // Opening the chat that is already open changes nothing.
    if (id === this.agent.sessionId?.()) return this.showAll();
    const chat = this.chat;
    let opened: OpenedChat;
    try {
      opened = await history.open(id);
    } catch (error) {
      this.options.log?.(error);
      return this.sendHistory(OPEN_FAILED);
    }
    // The user may have started another chat while this one loaded.
    if (chat !== this.chat || this.running) return this.discard(opened);
    this.begin();
    this.agent = this.start(opened.createAgent);
    try {
      this.replay(opened.events);
    } catch (error) {
      this.options.log?.(error);
      this.items = [];
      this.streamed.clear();
      this.notice('error', OPEN_FAILED, 'Pick another chat, or start a new one.');
    }
    if (opened.interrupted) this.notice('warning', INTERRUPTED);
    this.showAll();
  }

  /** The chat that was loaded is not wanted after all: let go of its log. */
  private discard(opened: OpenedChat): void {
    void opened.close().catch((error: unknown) => this.options.log?.(error));
  }

  /** Shows saved events at once, not one message at a time. */
  private replay(events: AgentEvent[]): void {
    const post = this.post;
    this.post = () => {};
    this.replaying = true;
    try {
      for (const event of events) this.show(event);
      this.flush();
    } finally {
      this.post = post;
      this.replaying = false;
    }
  }

  private async deleteSession(id: string): Promise<void> {
    let note: string | undefined;
    try {
      await this.options.history?.remove(id);
      if (id === this.agent.sessionId?.()) {
        // The open chat is gone: start a fresh one, but keep the list on screen.
        this.begin();
        this.agent = this.start();
        this.showAll(true);
      }
    } catch (error) {
      this.options.log?.(error);
      note = DELETE_FAILED;
    }
    await this.sendHistory(note);
  }

  private decide(message: Extract<ToHost, { type: 'decide' }>): void {
    const { approved, reason, edited, always } = message;
    this.agent.approvals?.decide(message.id, { approved, reason, edited, always });
  }

  private status(): Status {
    const model = this.agent.model?.() ?? this.options.model?.();
    const { auto, counts } = this.agent.approvals?.summary() ?? {};
    const { mode } = this;
    const trusted = this.isTrusted();
    return {
      model,
      usage: this.usage,
      context: this.context,
      ...(this.undoable.point !== undefined && { canUndo: true }),
      waiting: this.waiting,
      auto,
      counts,
      mode,
      trusted,
    };
  }

  private showAll(keepList = false): void {
    const running = this.running !== undefined;
    const keep = keepList ? { keepList } : {};
    this.post({ type: 'state', items: this.items, running, ...keep, ...this.status() });
    this.sendCommands();
  }

  /** The commands for the "/" menu, so the menu always matches the registry. */
  private sendCommands(): void {
    if (!this.options.slash) return;
    const commands = this.options.slash.registry
      .list()
      .slice(0, 50)
      .map(({ name, summary }) => ({ name, summary: summary.slice(0, 200) }));
    this.post({ type: 'slash_commands', commands });
  }

  private showStatus(): void {
    this.post({ type: 'status', ...this.status() });
  }

  private start(create: CreateAgent = this.createAgent): Agent {
    const chat = this.chat;
    return create((event) => {
      if (chat !== this.chat) return;
      // Only live events: a chat opened from history offers no undo.
      if (event.type === 'checkpoint_created') this.undoable.saw(event.checkpointId);
      if (event.type === 'warning' && isCheckpointFailure(event.message)) {
        this.undoable.failed();
      }
      this.show(event);
    });
  }

  private update(message: ToWebview): void {
    this.items = applyUpdate(this.items, message);
    this.post(message);
  }

  private say(id: string, role: 'user' | 'assistant', text: string): void {
    const item = { kind: 'message' as const, id, role, text: this.hide(text) };
    this.update({ type: 'item', item });
  }

  private notice(level: 'warning' | 'error', text: string, fix?: string): void {
    const item = { kind: 'notice' as const, id: newId(), level, text, fix };
    this.update({ type: 'item', item });
  }

  /** Anything new means that the wait for the provider is over. */
  private endPause(): void {
    if (!this.pauseId) return;
    const id = this.pauseId;
    this.pauseId = undefined;
    this.update({ type: 'remove', id });
  }

  /** Starts the agent, after any earlier run has finished touching things. */
  private async run(
    text: string,
    signal: AbortSignal,
    pictures: ImageBlock[],
    files: AttachedFile[],
  ): Promise<boolean> {
    let refused = false;
    const agent = this.agent;
    const earlier = this.unfinished;
    const work = (async () => {
      if (earlier) await abortable(earlier, signal);
      try {
        const result = await agent.run(text, signal, pictures, files);
        refused = (result as { refused?: boolean } | undefined)?.refused === true;
      } finally {
        // Part of the run: the chat is busy until the undo point is known.
        await this.settleUndo(agent);
      }
    })();
    const all = Promise.allSettled([earlier, work]);
    this.unfinished = all;
    void all.then(() => {
      if (this.unfinished === all) this.unfinished = undefined;
    });
    try {
      await work;
    } catch (error) {
      // Stopped while waiting for the earlier run.
      if (!(error instanceof AbortedError)) throw error;
    } finally {
      this.flush();
    }
    return refused;
  }

  /** True when the message was not taken. Without files it starts in the same tick. */
  private deliver(
    text: string,
    signal: AbortSignal,
    pictures: ImageBlock[],
    sent: readonly SentFile[],
  ): Promise<boolean> {
    if (!sent.length) return this.run(text, signal, pictures, []);
    return readFiles(sent, this.options.pdf).then((read) => {
      // Stop or New chat while reading: this message must not reach the agent.
      if (signal.aborted) return false;
      if (!('problem' in read)) return this.run(text, signal, pictures, read.files);
      this.notice('warning', this.hide(read.problem));
      return true;
    });
  }

  private slashContext(): SlashContext {
    return {
      setMode: (mode) => this.setMode(mode),
      newChat: () => this.newChat(),
      stop: () => this.stop(),
      cost: () => this.costText(),
      rules: async () => this.hide((await this.options.slash?.rules()) ?? ''),
      model: () => this.agent.model?.() ?? this.options.model?.(),
    };
  }

  private costText(): string {
    const used = this.usage;
    if (!used) return 'Nothing has been used in this chat yet.';
    const money =
      used.costUsd === undefined ? 'price unknown' : `$${used.costUsd.toFixed(4)}`;
    const guess = used.estimated ? ' (estimated)' : '';
    return `This chat has used ${used.tokens.toLocaleString('en-US')} tokens · ${money}${guess}.`;
  }

  /** True when `text` was a slash command and has been dealt with. */
  private async slash(text: string): Promise<boolean> {
    const slash = this.options.slash;
    if (!slash) return false;
    const outcome = await slash.registry.execute(text, this.slashContext());
    if (!outcome.handled) return false;
    if (outcome.unknown || outcome.refused) {
      // The words were not used: give them back, and say why (an unknown name only).
      this.post({ type: 'rejected', text });
      if (outcome.reply) this.notice('warning', this.hide(outcome.reply));
      return true;
    }
    // A command with nothing to say (like /new) leaves no trace in the new chat.
    if (outcome.reply) {
      this.say(newId(), 'user', text);
      this.say(newId(), 'assistant', this.hide(outcome.reply));
    }
    if (outcome.send) await this.send(outcome.send, true);
    return true;
  }

  private async send(
    text: string,
    plain = false,
    images: SentPicture[] = [],
    files: SentFile[] = [],
  ): Promise<void> {
    // Only a real command waits; ordinary text starts its run in the same tick.
    // A message with attachments is never a command: it would lose them.
    const attached = images.length + files.length > 0;
    const typed = !plain && !attached && this.options.slash && parseSlash(text);
    if (typed && (await this.slash(text))) {
      return;
    }
    if (this.running) {
      this.post({ type: 'rejected', text });
      return this.notice('warning', BUSY);
    }
    const read = readPictures(images);
    if ('problem' in read) {
      this.post({ type: 'rejected', text });
      return this.notice('warning', read.problem);
    }
    const running = new AbortController();
    const shown = this.items.length;
    this.running = running;
    this.waiting = false;
    this.undoable.startReply();
    // A new chat has a new agent: it must start with the mode in force.
    this.agent.setMode?.(this.agentMode());
    this.post({ type: 'running', running: true });
    this.showStatus();
    try {
      const refused = await this.deliver(text, running.signal, read.pictures, files);
      // The screen has let go of the attachments: hand them back.
      if (refused && attached && this.running === running) {
        this.post({ type: 'rejected', text });
      }
    } catch (error) {
      this.options.log?.(error);
      if (this.running === running) this.notice('error', CRASHED);
    }
    // A new chat may have taken over meanwhile.
    if (this.running !== running) return;
    this.running = undefined;
    this.showStatus();
    if (running.signal.aborted) {
      const added = this.items.slice(shown);
      const seen = added.some((i) => i.kind === 'message' && i.role === 'user');
      if (!seen) this.post({ type: 'rejected', text });
      this.notice('warning', 'Stopped.');
    }
    this.post({ type: 'running', running: false });
  }

  private async settleUndo(agent: Agent): Promise<void> {
    try {
      await this.undoable.settle(agent.changedSince?.bind(agent));
    } catch (error) {
      this.options.log?.(error);
    }
  }

  private async undo(): Promise<void> {
    const point = this.undoable.point;
    const agent = this.agent;
    if (point === undefined || this.running || !agent.restore) return;
    if (!this.isTrusted()) {
      return this.notice('warning', UNTRUSTED.text, UNTRUSTED.fix);
    }
    if (this.options.pipelineBusy?.()) {
      return this.notice('warning', UNDO_BUSY);
    }
    // Takes the place of a run, so nothing else touches the files meanwhile.
    const running = new AbortController();
    this.running = running;
    this.restoring = running;
    this.post({ type: 'running', running: true });
    const work = agent.restore(point, running.signal);
    this.unfinished = work.catch(() => {});
    try {
      const { kept } = await work;
      if (this.running !== running) return;
      this.undoable.clear();
      this.say(newId(), 'assistant', undoneText(kept, point));
    } catch (error) {
      if (this.running !== running) return;
      if (error instanceof AbortedError) {
        this.notice('warning', 'Stopped. Some files may already be back.');
      } else {
        this.options.log?.(error);
        const why = error instanceof KarigarError ? error.userMessage : undefined;
        this.notice('error', why ?? UNDO_FAILED);
      }
    }
    this.running = undefined;
    this.showStatus();
    this.post({ type: 'running', running: false });
  }

  private card(item: Tool): void {
    this.update({ type: 'item', item });
  }

  private requested(id: string, name: string, input: unknown): void {
    // The final summary is an answer to read, not a tool to watch.
    const summary = (input as { summary?: unknown } | null)?.summary;
    if (name === 'attempt_completion' && typeof summary === 'string') {
      return this.say(newId(), 'assistant', summary);
    }
    const card = `tool-${newId()}`;
    this.cards.set(id, card);
    const raw = targetOf(input);
    const target = raw === undefined ? raw : this.hide(raw).slice(0, MAX_TARGET);
    this.card({ kind: 'tool', id: card, name, status: 'running', target });
  }

  private answered(callId: string, content: string, isError: boolean): void {
    const card = this.cards.get(callId);
    const known = this.items.find((item) => item.id === card);
    if (known?.kind !== 'tool') return;
    const clean = this.hide(content);
    const long = clean.length > MAX_RESULT;
    const result = long ? clean.slice(0, MAX_RESULT) + CUT : clean;
    this.card({ ...known, status: isError ? 'failed' : 'done', result });
    // Counters of automatic approvals move with the work.
    this.showStatus();
  }

  /** A card for the user, showing exactly what would happen (see viewSafe). */
  private asked(asked: ApprovalCard): void {
    const mask = this.options.mask ?? ((text: string) => text);
    const card = viewCard(asked, (text) => this.hide(text), mask);
    this.update({
      type: 'item',
      item: {
        kind: 'approval',
        id: card.id,
        what: card.what,
        risk: card.risk,
        title: card.title,
        path: card.path,
        command: card.command,
        cwd: card.cwd,
        reason: card.reason,
        diff: card.diff,
        added: card.added,
        removed: card.removed,
        sensitive: card.sensitive,
        always: card.always,
        editable: card.editable,
        impact: card.impact,
        status: 'pending',
      },
    });
    this.showStatus();
    this.options.needsUser?.();
  }

  private words(id: string, text: string): void {
    const raw = this.streamed.add(id, text);
    if (raw !== undefined) this.draw(id, raw);
  }

  /** Shows the words of replies that were still waiting for a bigger step. */
  private flush(): void {
    for (const [id, raw] of this.streamed.waiting()) this.draw(id, raw);
  }

  private draw(id: string, raw: string): void {
    // The whole reply is checked each time: a key can arrive split between pieces.
    const shown = this.items.find((item) => item.id === id);
    // Shown only now, so a message with no words leaves no empty bubble.
    if (shown?.kind !== 'message') {
      return this.say(id, this.roles.get(id) ?? 'assistant', raw);
    }
    const clean = this.hide(raw);
    if (!clean.startsWith(shown.text)) {
      // Something already on screen turned out to be part of a key.
      return this.update({ type: 'item', item: { ...shown, text: clean } });
    }
    const more = clean.slice(shown.text.length);
    if (more) this.update({ type: 'append', id, text: more });
  }

  private show(event: AgentEvent): void {
    // Anything but more words means the words so far belong on screen first.
    if (event.type !== 'text_delta' && event.type !== 'reasoning_delta') this.flush();
    if (!this.replaying) this.options.note?.(event);
    this.endPause();
    switch (event.type) {
      case 'message_start':
        this.roles.set(event.messageId, event.role);
        // A new message from the user answers any question that was waiting.
        if (event.role === 'user') this.waiting = false;
        return;
      case 'run_started':
        this.waiting = false;
        return;
      case 'text_delta':
        return this.words(event.messageId, event.text);
      case 'message_discarded':
        return this.update({ type: 'remove', id: event.messageId });
      case 'tool_requested':
        return this.requested(event.call.id, event.call.name, event.call.input);
      case 'tool_result':
        return this.answered(event.toolUseId, event.content, event.isError);
      case 'approval_requested':
        // Cards are never saved, so a replay has none; this keeps it that way.
        if (!this.replaying) this.asked(event.approval);
        return;
      case 'approval_settled': {
        const known = this.items.find((item) => item.id === event.id);
        if (known?.kind !== 'approval') return;
        // The text to edit is no longer needed, and can be large.
        this.update({
          type: 'item',
          item: {
            ...known,
            editable: undefined,
            status: event.outcome,
            note: event.note,
          },
        });
        return this.showStatus();
      }
      case 'usage': {
        const total = event.meter?.total;
        if (!total) return;
        if (!event.summary) {
          this.context = contextOf(event.usage, this.agent.contextWindow?.());
        }
        const { costUsd, estimated } = total;
        this.usage = { tokens: total.in + total.out, costUsd, estimated };
        return this.showStatus();
      }
      case 'run_waiting':
        this.waiting = true;
        this.say(newId(), 'assistant', event.question);
        return this.showStatus();
      case 'provider_waiting':
        // Old pauses mean nothing in a chat that is opened again.
        if (!this.replaying) {
          this.pauseId = newId();
          const { message: text } = event;
          const item = {
            kind: 'notice' as const,
            id: this.pauseId,
            level: 'warning' as const,
            text,
          };
          this.update({ type: 'item', item });
        }
        return;
      case 'warning':
        return this.notice('warning', this.hide(event.message));
      case 'error': {
        const fix = event.fix ?? (event.retryable ? RETRY : CHECK);
        return this.notice('error', this.hide(event.userMessage), fix);
      }
    }
  }
}
