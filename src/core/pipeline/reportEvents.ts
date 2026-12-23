/**
 * What the stored events say about a run: test runs per task, the final check, the
 * reviewer's verdict, retries, usage per role and a short timeline. Events carry no
 * clock, so the timeline is an order, not times.
 */
import type { AgentEvent } from '../types';
import type { TestRun } from './reportSchema';
import { parseVerdict } from './taskParse';

export interface RoleUsage {
  role: string;
  tokens: number;
  costUsd: number | null;
}

export interface TaskDigest {
  runs: TestRun[];
  retries: { attempt: number; reason: string }[];
  reviewer?: 'APPROVE' | 'CHANGES_NEEDED';
}

export interface EventDigest {
  tasks: Map<string, TaskDigest>;
  /** The check of the whole project after the last task, when it ran. */
  final?: TestRun;
  /** The first test run of the run (expected to fail before any code exists). */
  first?: TestRun;
  /** Why the last helper could not work, when that is how the events end. */
  trouble?: string;
  usage: RoleUsage[];
  estimated: boolean;
  timeline: string[];
}

const MAX_TIMELINE = 300;

/** The final check is the last test run right before the accept question, with no role in between. */
function finalIndex(events: readonly AgentEvent[]): number | undefined {
  let gate = -1;
  events.forEach((e, i) => {
    if (e.type === 'gate_waiting' && e.kind === 'accept_result') gate = i;
  });
  // The run went on after that question (a retry, an edit): the check is out of date.
  for (let i = gate + 1; i < events.length; i++) {
    const e = events[i] as AgentEvent;
    // The summarizer works after the run ended: it does not make the check out of date.
    if ((e.type === 'role_started' && e.role !== 'summarizer') || e.type === 'retry')
      return undefined;
  }
  for (let i = gate - 1; i >= 0; i--) {
    const e = events[i] as AgentEvent;
    if (e.type === 'verify_result') return i;
    if (e.type === 'role_started' || e.type === 'role_finished' || e.type === 'retry')
      return;
  }
  return undefined;
}

export function digest(
  events: readonly AgentEvent[],
  titles: ReadonlyMap<string, string>,
): EventDigest {
  const out: EventDigest = {
    tasks: new Map(),
    usage: [],
    estimated: false,
    timeline: [],
  };
  const final = finalIndex(events);
  const say = (text: string) => {
    if (out.timeline.length < MAX_TIMELINE) out.timeline.push(text);
  };
  const task = (id: string): TaskDigest => {
    let found = out.tasks.get(id);
    if (!found) out.tasks.set(id, (found = { runs: [], retries: [] }));
    return found;
  };
  const roleUsage = new Map<string, { tokens: number; cost: number; known: boolean }>();
  const messages = new Map<string, string>();
  let role: string | undefined;
  let taskId: string | undefined;
  let lastSpent = 0;
  let owner: string | undefined;
  // The reviewer's finishing answers, by tool call: a refused one does not count.
  const finishes = new Map<string, string>();

  events.forEach((e, i) => {
    switch (e.type) {
      case 'run_started':
        return say('The run started.');
      case 'role_started': {
        role = e.role;
        lastSpent = 0;
        // Another helper started, so the earlier trouble was got over.
        if (e.role !== 'summarizer') out.trouble = undefined;
        if (e.taskId) taskId = e.taskId;
        const on = e.taskId ? ` on "${titles.get(e.taskId) ?? e.taskId}"` : '';
        return say(`${e.role} started${on}.`);
      }
      case 'message_start':
        owner = role === 'reviewer' ? taskId : undefined;
        if (owner) messages.set(e.messageId, '');
        return;
      case 'text_delta':
        if (messages.has(e.messageId) && (messages.get(e.messageId) ?? '').length < 2000)
          messages.set(e.messageId, (messages.get(e.messageId) ?? '') + e.text);
        return;
      case 'tool_requested': {
        const { id, name, input } = e.call;
        if (role !== 'reviewer' || name !== 'attempt_completion') return;
        const summary = (input as { summary?: unknown } | null)?.summary;
        if (typeof summary === 'string') finishes.set(id, summary);
        return;
      }
      case 'tool_result':
        if (e.isError) finishes.delete(e.toolUseId);
        return;
      case 'message_discarded':
        messages.delete(e.messageId);
        return;
      case 'role_finished': {
        if (e.role === 'reviewer' && taskId) {
          // The last answer of the session decides: its finish, or else its words.
          const said = [...finishes.values()].at(-1) ?? [...messages.values()].at(-1);
          const answer = parseVerdict(said ?? '');
          if (answer) task(taskId).reviewer = answer.verdict;
        }
        messages.clear();
        finishes.clear();
        return say(`${e.role} finished.`);
      }
      case 'verify_result': {
        const run: TestRun = {
          command: e.command,
          passed: e.passed,
          exitCode: e.exitCode,
          outputTail: e.outputTail,
        };
        out.first ??= run;
        if (i === final) {
          out.final = run;
          return say(
            `Final check of the whole project: ${e.passed ? 'passed' : 'failed'}.`,
          );
        }
        if (taskId) task(taskId).runs.push(run);
        return say(`Test run: ${e.passed ? 'passed' : 'failed'}.`);
      }
      case 'retry':
        task(e.taskId).retries.push({ attempt: e.attempt, reason: e.reason });
        return say(`Retry ${e.attempt} of "${titles.get(e.taskId) ?? e.taskId}".`);
      case 'usage': {
        const spent = e.meter?.spentUsd;
        // The meter counts a whole role session; a lower number is a new start.
        const money =
          spent === undefined ? 0 : spent >= lastSpent ? spent - lastSpent : spent;
        lastSpent = spent ?? lastSpent;
        const key = role ?? 'other';
        const row = roleUsage.get(key) ?? { tokens: 0, cost: 0, known: true };
        row.tokens += e.usage.in + e.usage.out;
        row.cost += money;
        row.known &&= spent !== undefined && e.meter?.total.costUsd !== undefined;
        roleUsage.set(key, row);
        out.estimated ||= e.usage.estimated === true;
        return;
      }
      case 'checkpoint_created':
        return say(`Checkpoint "${e.label}" saved (${e.checkpointId}).`);
      case 'gate_waiting':
        // Every task was dealt with, so an earlier trouble did not end the run.
        if (e.kind === 'accept_result') out.trouble = undefined;
        return say(`Waiting for the person: ${e.kind}.`);
      case 'warning':
        return say(`Warning: ${e.message}`);
      case 'error':
        // The summarizer works after the run: its trouble did not end it.
        if (role === 'summarizer') return;
        out.trouble = e.userMessage;
        return say(`${role ?? 'Karigar'} could not go on: ${e.userMessage}`);
      case 'run_finished':
        return say(`The run ended: ${e.status}.`);
      default:
        return;
    }
  });
  out.usage = [...roleUsage].map(([name, r]) => ({
    role: name,
    tokens: r.tokens,
    costUsd: r.known ? r.cost : null,
  }));
  return out;
}
