/** The system prompt: the shipped template with its blanks filled in. */
import SYSTEM_BASE from '../prompts/system_base.md';
import type { environmentDetails } from './environment';

export type Mode = 'act' | 'ask';

/** One pass, so blanks inside a value stay as they are. */
export function renderTemplate(
  template: string,
  values: Readonly<Record<string, string>>,
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    const value = Object.hasOwn(values, name) ? values[name] : undefined;
    if (value === undefined) throw new Error(`No value for "{{${name}}}" in a prompt`);
    return value;
  });
}

const ROLE: Record<Mode, string> = {
  act: 'Carry out the task yourself. Old messages may be shortened: never copy a "characters left out" note or a "[redacted]" mark into a file.',
  ask: 'Answer questions about the code. You can read it but cannot change anything. If the user asks for a change, say that it needs Act mode, which needs a trusted folder.',
};

export function renderSystemPrompt(input: {
  mode: Mode;
  environment: ReturnType<typeof environmentDetails>;
  projectRules: string;
  roleInstructions?: string;
}): string {
  return renderTemplate(SYSTEM_BASE.replace(/\r\n/g, '\n'), {
    ...input.environment,
    mode: input.mode,
    project_rules: input.projectRules || '(none)',
    role_instructions: input.roleInstructions ?? ROLE[input.mode],
    // The XML strategy adds its own tool text; native tools need none.
    tool_docs: '',
  }).trimEnd();
}
