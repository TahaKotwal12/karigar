/**
 * The one door to every tool: it checks who is asking and what they sent, caps
 * the answer, and turns every failure into words the model can act on.
 */
import type { ZodError } from 'zod';
import { AbortedError, FileSystemError, PolicyDeniedError } from '../errors';
import { redact } from '../safety/redact';
import type { ToolRisk } from '../types';
import { fail, type Tool, type ToolContext, type ToolOutcome } from './types';

const READ_ONLY: readonly ToolRisk[] = ['read', 'none'];
const EVERYTHING: readonly ToolRisk[] = ['read', 'none', 'write', 'exec'];

/** Roles not listed here get no tools. */
const ROLE_RISKS = new Map<string, readonly ToolRisk[]>([
  ['agent', EVERYTHING],
  ['developer', EVERYTHING],
  ['tester', EVERYTHING],
  ['planner', READ_ONLY],
  ['architect', READ_ONLY],
  ['reviewer', READ_ONLY],
  ['summarizer', READ_ONLY],
  ['ask', READ_ONLY],
]);

/** A backstop; each tool has its own, tighter limit. */
const MAX_OUTPUT = 150_000;

const describeInput = (error: ZodError) =>
  error.issues
    .slice(0, 5)
    .map(({ path, message }) => `${path.join('.') || 'input'}: ${message}`)
    .join('; ');

function describeFailure(name: string, error: unknown): string {
  if (error instanceof PolicyDeniedError) {
    return `Blocked: ${error.reason}. Use a path inside the workspace, relative to its root.`;
  }
  if (error instanceof FileSystemError) {
    return `${error.userMessage} Use list_files to see what is there.`;
  }
  const detail = error instanceof Error ? redact(error.message).slice(0, 300) : '';
  return `${name} failed: ${detail || 'unknown problem'}. Try a different approach.`;
}

function cap(outcome: ToolOutcome): ToolOutcome {
  if (outcome.content.length <= MAX_OUTPUT) return outcome;
  const content = `${outcome.content.slice(0, MAX_OUTPUT)}\n[cut off: the output was too long. Ask for less.]`;
  return { ...outcome, content };
}

export class ToolRegistry {
  private readonly tools = new Map<string, Tool>();

  register(tool: Tool): void {
    if (this.tools.has(tool.name)) {
      throw new Error(`Tool "${tool.name}" is already registered`);
    }
    this.tools.set(tool.name, tool);
  }

  get(name: string): Tool | undefined {
    return this.tools.get(name);
  }

  /**
   * The tools a role gets: what its kind of risk allows, and, when `allowed` is
   * given, only those names (a way to narrow a role, never to widen it).
   */
  toolsFor(role: string, allowed?: readonly string[]): Tool[] {
    const risks = ROLE_RISKS.get(role) ?? [];
    return [...this.tools.values()].filter(
      (tool) => risks.includes(tool.risk) && (!allowed || allowed.includes(tool.name)),
    );
  }

  /** Throws only AbortedError. */
  async execute(
    name: string,
    input: unknown,
    role: string,
    context: ToolContext,
    only?: readonly string[],
  ): Promise<ToolOutcome> {
    const allowed = this.toolsFor(role, only);
    const tool = allowed.find((candidate) => candidate.name === name);
    if (!tool) {
      const names = allowed.map((t) => t.name).join(', ') || 'none';
      return fail(
        `There is no tool "${name.slice(0, 60)}" for you. Use one of: ${names}.`,
      );
    }
    const parsed = tool.inputSchema.safeParse(input);
    if (!parsed.success) {
      return fail(`Wrong input for ${name}. ${describeInput(parsed.error)}`);
    }
    const taken: Pick<ToolOutcome, 'checkpoint' | 'warning'> = {};
    const beforeChange = async () => {
      const result = await context.checkpoints?.snapshot(
        `before ${name}`,
        context.signal,
      );
      if (result?.id) taken.checkpoint = result.id;
      if (result?.warning) taken.warning = result.warning;
    };
    try {
      if (context.signal?.aborted) throw new AbortedError();
      const outcome = await tool.run(parsed.data, { ...context, role, beforeChange });
      return { ...cap(outcome), ...taken };
    } catch (error) {
      if (error instanceof AbortedError) throw error;
      return { ...fail(describeFailure(name, error)), ...taken };
    }
  }
}
