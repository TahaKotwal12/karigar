/**
 * The debug bundle: what a bug report needs, built from a list of what may go in.
 * Of an event only its kind and a few fixed values are copied. Text that a model,
 * a person or a file could have written is left out, warnings included.
 */
import type { KarigarConfig } from '../config';
import type { Redact } from '../errors';
import { redactValue } from '../redactValue';
import type { AgentEvent } from '../types';
import { roleName, taskName, toolName } from './names';
import { homeHider, safeAddress } from './places';

const MAX_EVENTS = 200;

export interface BundleInput {
  versions: Record<string, string | boolean>;
  config: Pick<KarigarConfig, 'providers' | 'models' | 'roles' | 'problems'> &
    Partial<Pick<KarigarConfig, 'safety' | 'budget'>>;
  /** Other Karigar settings worth knowing. */
  settings: Record<string, unknown>;
  chat?: { events: readonly AgentEvent[] };
  pipeline?: { status: string; events: readonly AgentEvent[] };
  logs: readonly string[];
  /** The person's home folder, which usually holds their name. */
  home: string;
  redact: Redact;
}

/** What happened, without what was said. Undefined leaves the event out. */
function summary(event: AgentEvent): object | undefined {
  const { type } = event;
  switch (event.type) {
    case 'message_start':
    case 'text_delta':
    case 'reasoning_delta':
    case 'message_discarded':
    case 'history':
    case 'state_snapshot':
      return undefined;
    case 'tool_requested':
      return { type, tool: toolName(event.call.name) };
    case 'tool_result':
      return { type, isError: event.isError };
    case 'approval_settled':
      return { type, outcome: event.outcome };
    case 'usage':
      return { type, usage: event.usage };
    case 'role_started':
    case 'role_finished':
      return { type, role: roleName(event.role), taskId: taskName(event.taskId) };
    case 'verify_started':
      return { type, command: event.command };
    case 'verify_result': {
      const { command, passed, exitCode } = event;
      return { type, command, passed, exitCode };
    }
    case 'retry':
      return { type, taskId: taskName(event.taskId), attempt: event.attempt };
    case 'gate_waiting':
      return { type, kind: event.kind };
    case 'run_finished':
      return { type, status: event.status };
    case 'error': {
      const { userMessage, retryable, fix } = event;
      return { type, userMessage, retryable, fix };
    }
    default:
      return { type };
  }
}

function safely(event: AgentEvent): object | undefined {
  try {
    return summary(event);
  } catch {
    // A saved line with a missing part must not stop the report about it.
    return { type: 'unreadable' };
  }
}

const recent = (events: readonly AgentEvent[]) =>
  events.flatMap((event) => safely(event) ?? []).slice(-MAX_EVENTS);

export function buildBundle(input: BundleInput): string {
  const { config, chat, pipeline } = input;
  const hideHome = homeHider(input.home);
  const bundle = {
    about:
      'Karigar debug bundle. Chat messages, file contents and the keys Karigar knows are left out. Read it before sharing: names of files, folders, servers or models can appear.',
    versions: input.versions,
    providers: config.providers.map((p) => ({
      id: p.id,
      preset: p.presetId,
      adapter: p.adapter,
      address: safeAddress(p.baseUrl, p.presetId),
      model: p.defaultModel,
    })),
    // The person chose these names.
    models: Object.fromEntries(
      Object.entries(config.models).map(([key, model]) => [hideHome(key), model]),
    ),
    roles: config.roles,
    safety: config.safety,
    budget: config.budget,
    settings: input.settings,
    settingProblems: config.problems,
    lastChat: chat ? { events: recent(chat.events) } : null,
    lastPipelineRun: pipeline
      ? { status: pipeline.status, events: recent(pipeline.events) }
      : null,
    logs: input.logs,
  };
  const safe = redactValue(bundle, input.redact);
  // Values only: a user called "node" must not rename the field "node".
  const hidden = (_key: string, value: unknown) =>
    typeof value === 'string' ? hideHome(value) : value;
  return `${JSON.stringify(safe, hidden, 2)}\n`;
}
