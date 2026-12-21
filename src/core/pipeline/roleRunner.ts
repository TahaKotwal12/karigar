/**
 * Runs one pipeline role: a fresh agent (its own empty conversation) with the
 * tools, step limit and prompt of its profile, and a model of its own if the user
 * assigned one. The role's limits come from the profile through
 * `sessionOptionsFor`, never from the prompt.
 */
import { AgentSession, type RunResult, type SessionOptions } from '../agent/loop';
import type { AgentEvent } from '../types';
import { renderRolePrompt, sessionOptionsFor, type RoleProfile } from './roles';

/** What the settings may change per role: which model answers. */
export type ModelChoice = Partial<
  Pick<
    SessionOptions,
    | 'provider'
    | 'model'
    | 'baseUrl'
    | 'toolStrategy'
    | 'temperature'
    | 'maxOutput'
    | 'context'
  >
>;

type Fixed = 'role' | 'allowedTools' | 'roleInstructions' | 'maxIterations' | 'mode';

export interface RoleDeps {
  /** Shared by every role; the profile fills in the rest. */
  session: Omit<SessionOptions, Fixed | 'onEvent' | 'resume' | 'log'>;
  onEvent(event: AgentEvent): void;
  /** A model for this role, or undefined for the default one in `session`. */
  modelFor?(profile: RoleProfile): ModelChoice | undefined;
  log?: SessionOptions['log'];
}

const MODEL_KEYS = [
  'provider',
  'model',
  'baseUrl',
  'toolStrategy',
  'temperature',
  'maxOutput',
  'context',
] as const;

/** Only the model fields: anything else a settings object carries is dropped. */
function pickModel(choice: ModelChoice | undefined): ModelChoice {
  const picked: Record<string, unknown> = {};
  for (const key of MODEL_KEYS) {
    if (choice && key in choice && choice[key] !== undefined) picked[key] = choice[key];
  }
  return picked as ModelChoice;
}

/** Builds the session; kept apart so a caller can keep it to answer a question. */
export function createRoleSession(profile: RoleProfile, deps: RoleDeps): AgentSession {
  const limits = sessionOptionsFor(profile);
  return new AgentSession({
    ...deps.session,
    ...pickModel(deps.modelFor?.(profile)),
    ...limits,
    // Only roles that may change files get the "act" wording.
    mode: profile.writeScope === 'none' ? 'ask' : 'act',
    onEvent: deps.onEvent,
    ...(deps.log && { log: deps.log }),
  });
}

/** Sends role_started and role_finished around the work, even when it throws. */
export async function withRoleEvents<T>(
  profile: RoleProfile,
  deps: RoleDeps,
  taskId: string | undefined,
  work: () => Promise<T>,
): Promise<T> {
  const task = taskId === undefined ? {} : { taskId };
  deps.onEvent({ type: 'role_started', role: profile.name, ...task });
  try {
    return await work();
  } finally {
    deps.onEvent({ type: 'role_finished', role: profile.name, ...task });
  }
}

/** Runs the role once with its prompt filled in. */
export function runRole(
  profile: RoleProfile,
  values: Readonly<Record<string, string>>,
  deps: RoleDeps,
  signal: AbortSignal,
  taskId?: string,
): Promise<RunResult> {
  return withRoleEvents(profile, deps, taskId, () =>
    createRoleSession(profile, deps).run(renderRolePrompt(profile, values), signal),
  );
}

/**
 * Like runRole, but when the summary does not pass check the same agent is
 * told once what is missing and asked to finish again. The result may still fail
 * check: the caller decides what that means.
 */
export function runRoleChecked(
  profile: RoleProfile,
  values: Readonly<Record<string, string>>,
  deps: RoleDeps,
  signal: AbortSignal,
  options: {
    taskId?: string;
    /** A problem in plain words, or undefined when the summary is fine. */
    check(summary: string): string | undefined;
    /** What to say to the agent about that problem. */
    reminder(problem: string): string;
  },
): Promise<RunResult> {
  return withRoleEvents(profile, deps, options.taskId, async () => {
    const session = createRoleSession(profile, deps);
    const first = await session.run(renderRolePrompt(profile, values), signal);
    if (first.status !== 'completed') return first;
    const problem = options.check(first.summary);
    if (problem === undefined) return first;
    return session.run(options.reminder(problem), signal);
  });
}

// ---- feedback to the Developer ---------------------------------------------------

/** From docs/PIPELINE.md: the last 6000 characters of the output, nothing else. */
export const FEEDBACK_OUTPUT_CHARS = 6000;

export interface FeedbackInput {
  /** The attempt that just failed (1 for the first). */
  attempt: number;
  maxAttempts: number;
  command?: string;
  output?: string;
  reviewerNotes?: string;
}

/** Text for the Developer's `{{feedback}}` blank. Empty when there is nothing to say. */
export function feedbackFor(input: FeedbackInput): string {
  const { attempt, maxAttempts, command, output, reviewerNotes } = input;
  const notes = reviewerNotes?.trim();
  if (!command && !output && !notes) return '';
  const parts = [`This was attempt ${attempt} of ${maxAttempts}. It was not accepted.`];
  if (command || output) {
    const tail = (output ?? '').slice(-FEEDBACK_OUTPUT_CHARS).trim();
    parts.push(
      `Last test command: ${command ?? '(unknown)'}`,
      `Its output (last ${FEEDBACK_OUTPUT_CHARS} characters):\n--- begin output ---\n${tail || '(no output)'}\n--- end output ---`,
    );
  }
  if (notes) parts.push(`Reviewer notes:\n${notes}`);
  return parts.join('\n\n');
}
