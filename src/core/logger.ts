import type { Redact } from './errors';
import { redactValue } from './redactValue';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  level: LogLevel;
  time: number;
  message: string;
  data?: unknown;
}

export type Logger = Record<LogLevel, (message: string, data?: unknown) => void>;

export interface LoggerOptions {
  sink: (entry: LogEntry) => void;
  /** Required on purpose: there is no way to build an unredacted logger by accident. */
  redact: Redact;
  /** A function is asked each time, so a changed setting counts at once. */
  level?: LogLevel | (() => LogLevel);
  now?: () => number;
}

const ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

export function createLogger(options: LoggerOptions): Logger {
  const { sink, redact, level = 'info', now = Date.now } = options;

  const write = (entryLevel: LogLevel, message: string, data?: unknown): void => {
    let lowest: LogLevel = 'info';
    try {
      lowest = typeof level === 'function' ? level() : level;
    } catch {
      // A setting that cannot be read must not break the caller.
    }
    if (ORDER[entryLevel] < ORDER[lowest]) return;
    const entry: LogEntry = { level: entryLevel, time: now(), message: '' };
    try {
      entry.message = redact(message);
      if (data !== undefined) entry.data = redactValue(data, redact);
    } catch {
      // Fail closed: never write text that could not be redacted.
      entry.message = '[log entry dropped: redaction failed]';
    }
    try {
      sink(entry);
    } catch {
      // Logging must never break the task that is being logged.
    }
  };

  return {
    debug: (message, data) => write('debug', message, data),
    info: (message, data) => write('info', message, data),
    warn: (message, data) => write('warn', message, data),
    error: (message, data) => write('error', message, data),
  };
}
