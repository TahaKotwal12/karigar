import type { ZodType } from 'zod';

export type Block =
  | { type: 'text'; text: string }
  /** A picture from the person. `data` is base64 text; see core/images.ts. */
  | {
      type: 'image';
      mediaType: 'image/png' | 'image/jpeg' | 'image/webp';
      data: string;
      name: string;
    }
  | { type: 'tool_use'; id: string; name: string; input: unknown; providerData?: unknown }
  | { type: 'tool_result'; toolUseId: string; content: string; isError: boolean }
  /** `providerData` is opaque and sent back unchanged (e.g. a thinking signature). */
  | { type: 'reasoning'; text: string; providerData?: unknown };

export interface Message {
  role: 'user' | 'assistant';
  content: Block[];
}

/** 'none' is for control tools (ask_followup_question, attempt_completion). */
export type ToolRisk = 'read' | 'write' | 'exec' | 'none';

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: ZodType;
  risk: ToolRisk;
  /** Sent to the model as it is, instead of one made from `inputSchema`. */
  jsonSchema?: Record<string, unknown>;
}

export interface ModelCaps {
  contextWindow: number;
  maxOutput: number;
  nativeTools: boolean;
  vision: boolean;
  reasoning: boolean;
  inputPricePerM?: number;
  outputPricePerM?: number;
}

/** Token counts. `estimated` is set when the provider did not report them. */
export interface Usage {
  in: number;
  out: number;
  cached?: number;
  estimated?: boolean;
}

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
  /** Opaque, sent back unchanged with the tool_use block (e.g. a signature). */
  providerData?: unknown;
}

export type StopReason = 'end' | 'tool_use' | 'max_tokens' | 'other';

export type StreamEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'reasoning_delta'; text: string }
  /** A finished reasoning block, to be stored and sent back as it is. */
  | { type: 'reasoning_done'; text: string; providerData?: unknown }
  | ({ type: 'tool_call' } & ToolCall)
  | ({ type: 'usage' } & Usage)
  | { type: 'done'; stopReason: StopReason };

/** Token and money totals. `costUsd` is missing when a price is unknown. */
export interface Totals {
  in: number;
  out: number;
  /** True when any part had to be guessed. */
  estimated: boolean;
  costUsd?: number;
}

/** Enough to carry the counting and the budget on later. */
export interface MeterSnapshot {
  total: Totals;
  run: Totals;
  spentUsd: number;
}

/** What other code is touched by a change: shown on the approval card. */
export interface WriteImpact {
  items: {
    name: string;
    kind: string;
    /** Where it is defined, such as "src/a.ts:5". */
    at: string;
    /** False when the code engine gave no answer: then there is no count. */
    answered: boolean;
    /** Uses outside its own lines. */
    total: number;
    files: number;
    /** Only the first few hundred places were checked, so the counts are minimums. */
    partial?: true;
    /** A few of them, such as "src/b.ts:3". */
    places: string[];
  }[];
  /** Why the list may be incomplete. */
  note?: string;
}

/** What an approval card shows. Everything in it survives JSON. */
export interface ApprovalCard {
  id: string;
  /** The tool call that is waiting, when known. */
  toolUseId?: string;
  what: 'write' | 'delete' | 'read' | 'exec';
  risk: 'write' | 'delete' | 'read' | 'exec-safe' | 'exec-other';
  title: string;
  path?: string;
  command?: string;
  cwd?: string;
  /** Why Karigar is asking, in plain words. */
  reason?: string;
  /** The change as text, already cut to a readable length. */
  diff?: string;
  added?: number;
  removed?: number;
  /** Changes what runs later: it is never approved automatically. */
  sensitive: boolean;
  /** The words of the "always allow" button; missing when it must not be offered. */
  always?: string;
  /** The proposed new text, when the user may change it before approving. */
  editable?: string;
  /** Who uses what the change touches. */
  impact?: WriteImpact;
}

export type ApprovalOutcome = 'approved' | 'rejected' | 'cancelled';

export type GateKind =
  | 'plan_approval'
  | 'retries_exhausted'
  | 'budget'
  | 'need_test_command'
  | 'accept_result';

/** Everything the UI and the event log see. All fields must survive JSON. */
export type AgentEvent =
  /** A message's text follows as text_delta events, for both roles. */
  | { type: 'message_start'; messageId: string; role: Message['role'] }
  | { type: 'reasoning_delta'; messageId: string; text: string }
  | { type: 'text_delta'; messageId: string; text: string }
  | { type: 'tool_requested'; call: ToolCall }
  | { type: 'tool_approved'; toolUseId: string }
  | { type: 'tool_denied'; toolUseId: string; reason?: string }
  /** Shown on screen only; not saved in the event log. */
  | { type: 'approval_requested'; approval: ApprovalCard }
  | { type: 'approval_settled'; id: string; outcome: ApprovalOutcome; note?: string }
  | { type: 'tool_result'; toolUseId: string; content: string; isError: boolean }
  | { type: 'checkpoint_created'; checkpointId: string; label: string }
  /** `summary`: the call that shortened old messages, not a reply. */
  | { type: 'usage'; usage: Usage; meter?: MeterSnapshot; summary?: true }
  /** The conversation from `from` onwards is now `messages`. */
  | { type: 'history'; from: number; messages: Message[] }
  /** A file that changes what runs later was written. */
  | { type: 'sensitive_written' }
  | { type: 'run_started' }
  /** Starts a new log file, so older ones can be dropped. */
  | {
      type: 'state_snapshot';
      meter?: MeterSnapshot;
      waiting: boolean;
      running: boolean;
      sensitive: boolean;
    }
  | { type: 'run_waiting'; question: string; options?: string[] }
  | { type: 'role_started'; role: string; taskId?: string }
  | { type: 'role_finished'; role: string; taskId?: string }
  | { type: 'verify_started'; command: string }
  | {
      type: 'verify_result';
      command: string;
      passed: boolean;
      exitCode: number | null;
      outputTail: string;
    }
  | { type: 'retry'; taskId: string; attempt: number; reason: string }
  | { type: 'gate_waiting'; gateId: string; kind: GateKind; message: string }
  | { type: 'warning'; message: string }
  /** Nothing is wrong yet: a pause before asking the provider again. */
  | { type: 'provider_waiting'; message: string }
  | { type: 'run_finished'; status: 'completed' | 'stopped' | 'failed' | 'interrupted' }
  /** A half reply that is being asked for again: take it off the screen. */
  | { type: 'message_discarded'; messageId: string }
  | { type: 'error'; userMessage: string; retryable: boolean; fix?: string };
