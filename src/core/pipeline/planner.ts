/**
 * The Planner: one read-only agent that turns a requirement into a short list of
 * tasks. Its answer must be JSON; if it is not, it is told why and asked once more.
 */
import {
  AgentSession,
  type RunResult,
  type SessionOptions,
  type StopReason,
} from '../agent/loop';
import PLANNER_PROMPT from '../prompts/planner.md';
import { renderTemplate } from '../agent/prompts';
import { parsePlan } from './planSchema';
import type { Plan } from './types';

/** The part of AgentSession the planner needs; tests may pass a pretend one. */
export interface PlannerSession {
  run(input: string, signal: AbortSignal): Promise<RunResult>;
}

export type PlanResult =
  | { status: 'planned'; plan: Plan }
  /** The planner asked the person something: pass the answer to `answer`. */
  | { status: 'waiting'; question: string; options?: string[] }
  /** Still not valid after the one retry. */
  | { status: 'invalid'; message: string }
  | { status: 'stopped'; reason: StopReason }
  | { status: 'failed'; userMessage: string };

export const PLANNER_ROLE = 'planner';

const PLANNER_JOB =
  'Plan the work. You can read and search the project but cannot change anything. Finish with attempt_completion holding only the plan JSON.';

/**
 * The one way to build the planner's session, so it can never be given write or
 * command tools by mistake: the role comes from here, not from the caller.
 */
export function createPlannerSession(
  options: Omit<SessionOptions, 'role' | 'roleInstructions' | 'mode'>,
): AgentSession {
  return new AgentSession({
    ...options,
    role: PLANNER_ROLE,
    mode: 'ask',
    roleInstructions: PLANNER_JOB,
  });
}

/** Said when the planner replies after a question, in the same chat. */
const retryMessage = (error: string) =>
  `Your answer was not a valid plan: ${error}\nFinish again with attempt_completion whose summary is ONLY the corrected JSON, with no other text.`;

export function createPlanner(session: PlannerSession) {
  let retried = false;

  async function settle(result: RunResult, signal: AbortSignal): Promise<PlanResult> {
    if (result.status === 'waiting') {
      const { question, options } = result;
      return { status: 'waiting', question, ...(options && { options }) };
    }
    if (result.status === 'stopped') return { status: 'stopped', reason: result.reason };
    if (result.status === 'failed')
      return { status: 'failed', userMessage: result.userMessage };
    const parsed = parsePlan(result.summary);
    if (parsed.ok) return { status: 'planned', plan: parsed.plan };
    if (retried) {
      return {
        status: 'invalid',
        message: `The planner did not produce a usable plan: ${parsed.error}`,
      };
    }
    retried = true;
    return settle(await session.run(retryMessage(parsed.error), signal), signal);
  }

  return {
    /** Starts planning for a requirement. */
    async plan(requirement: string, signal: AbortSignal): Promise<PlanResult> {
      retried = false;
      const prompt = renderTemplate(PLANNER_PROMPT.replace(/\r\n/g, '\n'), {
        requirement,
      });
      return settle(await session.run(prompt, signal), signal);
    },
    /** Gives the planner the person's answer to its question. */
    async answer(text: string, signal: AbortSignal): Promise<PlanResult> {
      return settle(await session.run(text, signal), signal);
    },
  };
}
