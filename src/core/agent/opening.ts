/** The system prompt of one session, with the project's own rules. */
import type { ToolContext } from '../tools/types';
import { abortable } from './abortable';
import { environmentDetails } from './environment';
import { renderSystemPrompt, type Mode } from './prompts';
import { loadRules, untrustedRules } from './rules';

export async function openingPrompt(
  tools: ToolContext,
  mode: Mode,
  maxRuleChars: number,
  warn: (message: string) => void,
  signal: AbortSignal,
  roleInstructions: string | undefined,
  trusted: boolean,
): Promise<string> {
  const { fs, root, platform = process.platform, now = Date.now } = tools;
  const rules = trusted
    ? await abortable(loadRules(fs, root, platform, maxRuleChars), signal)
    : await abortable(untrustedRules(fs, root, platform), signal);
  for (const warning of rules.warnings) warn(warning);
  return renderSystemPrompt({
    mode,
    environment: environmentDetails({ platform, root, now: now() }),
    projectRules: rules.text,
    roleInstructions,
  });
}
