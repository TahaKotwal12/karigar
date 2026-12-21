import type { z, ZodType } from 'zod';
import type { ImageBlock } from '../images';
import type {
  ApprovalPort,
  CodeIndexPort,
  FileSystemPort,
  PdfPort,
  TerminalPort,
} from '../ports';
import type { ToolSpec } from '../types';

export interface ToolContext {
  fs: FileSystemPort;
  /** The workspace folder. */
  root: string;
  approval: ApprovalPort;
  /** Set by the registry; write tools refuse without it. */
  role?: string;
  /** From the safety settings; the write guard has defaults. */
  testGlobs?: readonly string[];
  /** Without it, PDF files cannot be read or made. */
  pdf?: PdfPort;
  /** Without it, execute_command is refused. */
  terminal?: TerminalPort;
  commands?: { autoApproveSafe: boolean; timeoutSec: number; allowPush?: boolean };
  /** The environment commands start from; secrets are removed. */
  env?: Record<string, string | undefined>;
  /** Shared by all calls of one task. Without it nothing runs unasked. */
  session?: { sensitiveWritten: boolean };
  /** Snapshots taken before anything changes. It must not fail the tool. */
  checkpoints?: {
    /** Told of each file right before it is changed. */
    keep?(path: string): Promise<void>;
    snapshot(
      label: string,
      signal?: AbortSignal,
    ): Promise<{ id?: string; warning?: string }>;
  };
  /** The editor's code engine, when there is one: who uses what a change touches. */
  code?: CodeIndexPort;
  /** Set by the registry; call it right before changing anything. */
  beforeChange?: () => Promise<void>;
  /** Called when a command ran without asking, so the user can see the count. */
  onAutoRun?: () => void;
  /** Ties an approval card to the call that asked for it. */
  toolUseId?: string;
  signal?: AbortSignal;
  /** Only tests set these two. */
  platform?: NodeJS.Platform;
  now?: () => number;
}

/** Tells the agent loop to stop and do something other than call the model. */
export type ControlSignal =
  | { type: 'ask'; question: string; options?: string[] }
  | { type: 'complete'; summary: string };

export interface ToolOutcome {
  ok: boolean;
  /** For the model. Untrusted: wrap it before putting it in a conversation. */
  content: string;
  signal?: ControlSignal;
  /** The snapshot taken before this call changed something. */
  checkpoint?: string;
  /** Shown to the model after the results. */
  pictures?: ImageBlock[];
  /** For the user, not the model. */
  warning?: string;
}

export interface Tool extends ToolSpec {
  /** `input` must already have passed `inputSchema`; the registry does that. */
  run(input: unknown, context: ToolContext): Promise<ToolOutcome>;
}

export function defineTool<S extends ZodType>(
  tool: Omit<Tool, 'run' | 'inputSchema'> & {
    inputSchema: S;
    run(input: z.output<S>, context: ToolContext): Promise<ToolOutcome>;
  },
): Tool {
  return {
    ...tool,
    run: (input, context) => tool.run(input as z.output<S>, context),
  };
}

export const ok = (content: string): ToolOutcome => ({ ok: true, content });
export const fail = (content: string): ToolOutcome => ({ ok: false, content });
