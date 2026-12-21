/**
 * The "Karigar" log: lines for the output panel, and the newest ones kept for the
 * debug bundle. Everything is redacted before it is written.
 */
import { toolName } from '../core/diagnostics/names';
import { KarigarError, type Redact } from '../core/errors';
import { createLogger, type LogLevel } from '../core/logger';
import type { AgentEvent } from '../core/types';

const KEPT = 500;
const LEVELS: readonly unknown[] = ['debug', 'info', 'warn', 'error'];

export interface LogBookOptions {
  write(line: string): void;
  /** The setting as typed; anything unknown means "info". */
  level(): unknown;
  redact: Redact;
  now?: () => number;
}

/** Where it happened and what kind it is. The message can quote anything. */
function describe(error: unknown) {
  if (!(error instanceof Error)) return { kind: typeof error };
  const { code, status } = error as { code?: unknown; status?: unknown };
  // The stack starts with the message, whose lines could pass for places.
  const stack = error.stack ?? '';
  const after = stack.indexOf(error.message);
  const frames = (after < 0 ? '' : stack.slice(after + error.message.length))
    .split('\n')
    .filter((line) => /^\s+at .*:\d+:\d+\)?$/.test(line))
    .slice(0, 8)
    .map((line) => line.trim());
  return {
    kind: error.name,
    ...(error instanceof KarigarError && { means: error.userMessage }),
    ...(typeof code === 'string' && /^[\w.-]{1,40}$/.test(code) && { code }),
    ...(typeof status === 'number' && { status }),
    at: frames,
  };
}

export function createLogBook(options: LogBookOptions) {
  const kept: string[] = [];
  const logger = createLogger({
    redact: options.redact,
    now: options.now,
    level: () => {
      const wanted = options.level();
      return LEVELS.includes(wanted) ? (wanted as LogLevel) : 'info';
    },
    sink: ({ level, time, message, data }) => {
      const extra = data === undefined ? '' : ` ${JSON.stringify(data)}`;
      const line = `${new Date(time).toISOString()} [${level}] ${message}${extra}`;
      kept.push(line);
      if (kept.length > KEPT) kept.shift();
      options.write(line);
    },
  });
  /**
   * Writes down how a run went. A warning's words are not copied: they can quote
   * the model, the person or a file. An error's words are always Karigar's own.
   */
  const note = (event: AgentEvent) => {
    if (event.type === 'tool_requested') {
      logger.debug(`Tool: ${toolName(event.call.name)}`);
    }
    if (event.type === 'warning') logger.warn('A warning was shown.');
    if (event.type === 'error') logger.error(event.userMessage);
    if (event.type === 'run_finished') logger.info(`Run finished: ${event.status}`);
  };
  const problem = (error: unknown) => {
    logger.error('Unexpected problem', describe(error));
  };
  return { logger, note, problem, recent: () => [...kept] };
}
