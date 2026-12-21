/**
 * The approval port behind the chat. A request becomes a card the user answers;
 * a few kinds may skip the card when the user allowed that. It imports nothing
 * from VS Code: the diff editor is reached through a port.
 */
import { AbortedError } from '../core/errors';
import { newId } from '../core/ids';
import type {
  ApprovalDecision,
  ApprovalPort,
  ApprovalRequest,
  DiffViewerPort,
} from '../core/ports';
import { evaluateCommand } from '../core/safety/commandPolicy';
import type { AgentEvent, ApprovalCard, ApprovalOutcome } from '../core/types';

export interface AutoSettings {
  /** From the settings, read each time so a change counts at once. */
  writes: boolean;
  safeCommands: boolean;
}

export interface ApprovalOptions {
  settings(): AutoSettings;
  emit(event: AgentEvent): void;
  viewer?: DiffViewerPort;
  log?(error: unknown): void;
}

/** What the user chose on a card. */
export interface Choice {
  approved: boolean;
  reason?: string;
  /** The user's own text for a write. */
  edited?: string;
  /** Also allow this kind of action for the rest of the chat. */
  always?: boolean;
}

export interface ApprovalSummary {
  /** Names of the kinds that now go ahead without asking. */
  auto: string[];
  counts: { approved: number; rejected: number; auto: number };
}

interface Pending {
  request: ApprovalRequest;
  risk: ApprovalCard['risk'];
  settle(decision: ApprovalDecision, outcome: ApprovalOutcome, note?: string): void;
}

const MAX_DIFF = 6000;
/** A longer text is edited in the editor's own diff, not in the chat. */
const MAX_EDITABLE = 50_000;
const MAX_REASON = 1000;
const CLOSED: ApprovalDecision = {
  approved: false,
  reason: 'The chat was closed before the user answered.',
};

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n… (cut short)` : text;
}

function lineCounts(diff: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) added++;
    else if (line.startsWith('-') && !line.startsWith('---')) removed++;
  }
  return { added, removed };
}

/** The card waits this long for the list of who uses what changes, then shows without it. */
const IMPACT_MS = 6000;

/** Who uses what changes. A failure, a silence or Stop must never stop the question. */
async function impactOf(request: ApprovalRequest, signal?: AbortSignal) {
  if (request.kind !== 'write' || !request.impact) return undefined;
  const stop = new AbortController();
  const forward = () => stop.abort();
  signal?.addEventListener('abort', forward, { once: true });
  const timer = setTimeout(forward, IMPACT_MS);
  const gaveUp = new Promise<undefined>((resolve) =>
    stop.signal.addEventListener('abort', () => resolve(undefined), { once: true }),
  );
  try {
    return await Promise.race([request.impact(stop.signal), gaveUp]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forward);
  }
}

function riskOf(request: ApprovalRequest): ApprovalCard['risk'] {
  // A plug-in tool can do anything its server can: never "always allow".
  if (request.kind === 'tool') return 'exec-other';
  if (request.kind !== 'exec') return request.kind;
  return evaluateCommand(request.command, {}).decision === 'allow'
    ? 'exec-safe'
    : 'exec-other';
}

export class ChatApproval implements ApprovalPort {
  private readonly pending = new Map<string, Pending>();
  private readonly shown = new Set<string>();
  private closed = false;
  private session = { writes: false, safeCommands: false };
  private counts = { approved: 0, rejected: 0, auto: 0 };

  constructor(private readonly options: ApprovalOptions) {}

  /** Used by the command tool, which decides for itself when to run unasked. */
  autoApproveSafeCommands(): boolean {
    return this.options.settings().safeCommands || this.session.safeCommands;
  }

  private autoWrites(): boolean {
    return this.options.settings().writes || this.session.writes;
  }

  noteAutoRun(): void {
    this.counts.auto++;
  }

  summary(): ApprovalSummary {
    const auto = [];
    if (this.autoWrites()) auto.push('file changes');
    if (this.autoApproveSafeCommands()) auto.push('safe commands');
    return { auto, counts: { ...this.counts } };
  }

  async request(
    request: ApprovalRequest,
    signal?: AbortSignal,
  ): Promise<ApprovalDecision> {
    if (signal?.aborted) throw new AbortedError();
    if (this.closed) return CLOSED;
    // Only plain writes may skip the card. A write that changes what runs later,
    // a delete, a secret file and any command that is not safe always ask.
    if (request.kind === 'write' && !request.sensitive && this.autoWrites()) {
      this.counts.auto++;
      return { approved: true };
    }
    // Wait only when there is something to look up: no card may be delayed otherwise.
    let impact: ApprovalCard['impact'];
    if (request.kind === 'write' && request.impact) {
      impact = await impactOf(request, signal);
      if (signal?.aborted) throw new AbortedError();
      if (this.closed) return CLOSED;
    }
    const id = newId();
    const risk = riskOf(request);
    return new Promise<ApprovalDecision>((resolve, reject) => {
      const onAbort = () => {
        this.pending.delete(id);
        this.drop(id);
        this.options.emit({ type: 'approval_settled', id, outcome: 'cancelled' });
        reject(new AbortedError());
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(id, {
        request,
        risk,
        settle: (decision, outcome, note) => {
          signal?.removeEventListener('abort', onAbort);
          this.pending.delete(id);
          this.drop(id);
          this.options.emit({
            type: 'approval_settled',
            id,
            outcome,
            ...(note && { note }),
          });
          resolve(decision);
        },
      });
      this.options.emit({
        type: 'approval_requested',
        approval: { ...this.card(id, request, risk), ...(impact && { impact }) },
      });
    });
  }

  private card(id: string, request: ApprovalRequest, risk: ApprovalCard['risk']) {
    const base = {
      id,
      risk,
      ...(request.toolUseId && { toolUseId: request.toolUseId }),
    };
    switch (request.kind) {
      case 'write': {
        const diff = cut(request.diff, MAX_DIFF);
        const editable = request.after.length <= MAX_EDITABLE;
        return {
          ...base,
          what: 'write',
          title: request.before === null ? 'Create a file' : 'Change a file',
          path: request.path,
          diff,
          ...lineCounts(request.diff),
          sensitive: request.sensitive === true,
          ...(request.sensitive
            ? { reason: 'This file changes what runs later, so Karigar always asks.' }
            : { always: 'Always allow file changes in this chat' }),
          ...(editable && { editable: request.after }),
        } satisfies ApprovalCard;
      }
      case 'delete':
        return {
          ...base,
          what: 'delete',
          title: 'Delete files',
          path: request.paths.join(', '),
          reason: request.reason,
          sensitive: false,
        } satisfies ApprovalCard;
      case 'read':
        return {
          ...base,
          what: 'read',
          title: 'Read a file with secrets',
          path: request.path,
          reason: request.reason,
          sensitive: true,
        } satisfies ApprovalCard;
      case 'tool':
        return {
          ...base,
          what: 'exec',
          title: `Use a plug-in tool: ${request.server} › ${request.tool}`,
          command: request.args,
          reason: 'A plug-in can do whatever its server allows, so Karigar always asks.',
          sensitive: false,
        } satisfies ApprovalCard;
      case 'exec':
        return {
          ...base,
          what: 'exec',
          title: 'Run a command',
          command: request.command,
          cwd: request.cwd,
          reason: request.reason,
          sensitive: false,
          ...(risk === 'exec-safe' && {
            always: 'Always allow safe commands in this chat',
          }),
        } satisfies ApprovalCard;
    }
  }

  /** The answer from the card. An unknown or already answered card is ignored. */
  decide(id: string, choice: Choice): void {
    const waiting = this.pending.get(id);
    if (!waiting) return;
    const { request, risk } = waiting;
    if (!choice.approved) {
      this.counts.rejected++;
      const reason = choice.reason?.trim().slice(0, MAX_REASON);
      waiting.settle(
        { approved: false, ...(reason && { reason }) },
        'rejected',
        reason || undefined,
      );
      return;
    }
    const proposed = request.kind === 'write' ? request.after : undefined;
    let edited = typeof choice.edited === 'string' ? choice.edited : undefined;
    // A text box gives back plain line breaks: compare without them, and keep Windows ones.
    const plain = (text: string) => text.replaceAll('\r\n', '\n');
    const changed =
      proposed !== undefined && edited !== undefined && plain(edited) !== plain(proposed);
    if (changed && proposed?.includes('\r\n')) {
      edited = plain(edited ?? '').replaceAll('\n', '\r\n');
    }
    if (choice.always) {
      if (request.kind === 'write' && !request.sensitive) this.session.writes = true;
      if (risk === 'exec-safe') this.session.safeCommands = true;
    }
    this.counts.approved++;
    waiting.settle(
      { approved: true, ...(changed && { editedContent: edited }) },
      'approved',
      changed ? 'You changed the text before approving.' : undefined,
    );
  }

  /** Opens the editor's own diff for a write, on the user's click only. */
  async viewDiff(id: string): Promise<void> {
    const request = this.pending.get(id)?.request;
    if (request?.kind !== 'write' || !this.options.viewer) return;
    this.shown.add(id);
    try {
      await this.options.viewer.show(id, {
        path: request.path,
        before: request.before ?? '',
        after: request.after,
      });
    } catch (error) {
      this.options.log?.(error);
      this.options.emit({
        type: 'warning',
        message:
          'The diff could not be opened. The changes are listed on the approval card.',
      });
    }
  }

  /** Forgets the diff text of an answered card, so nothing lingers in memory. */
  private drop(id: string): void {
    if (this.shown.delete(id)) this.options.viewer?.forget(id);
  }

  /** Answers every waiting card with "no", because the chat is over. */
  dispose(): void {
    this.closed = true;
    for (const waiting of [...this.pending.values()]) {
      waiting.settle(CLOSED, 'cancelled');
    }
    for (const id of this.shown) this.options.viewer?.forget(id);
    this.shown.clear();
  }
}
