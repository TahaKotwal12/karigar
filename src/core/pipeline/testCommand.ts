/**
 * Reads `karigar.testCommand`. The setting is application-scoped (ADR 21): a project's
 * own settings cannot set it, so a downloaded repository cannot choose what runs.
 * The command still goes through the command policy and approval when it runs.
 */
import type { SettingsPort } from '../ports';

export const MAX_TEST_COMMAND = 500;

export interface TestCommandSetting {
  /** Undefined when nothing usable is set. */
  command?: string;
  /** Plain words for the settings problems list. */
  problem?: string;
}

export function readTestCommand(settings: SettingsPort): TestCommandSetting {
  const value = settings.get('testCommand');
  if (value === undefined || value === null || value === '') return {};
  if (typeof value !== 'string') {
    return {
      problem:
        'karigar.testCommand is not text and was ignored. Fix it in settings.json.',
    };
  }
  const command = value.trim();
  if (!command) return {};
  if (/[\r\n]/.test(command)) {
    return {
      problem:
        'karigar.testCommand must be one line and was ignored. Fix it in settings.json.',
    };
  }
  if (command.length > MAX_TEST_COMMAND) {
    return {
      problem: `karigar.testCommand is longer than ${MAX_TEST_COMMAND} characters and was ignored. Fix it in settings.json.`,
    };
  }
  return { command };
}
