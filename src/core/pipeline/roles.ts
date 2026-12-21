/**
 * The roles of the pipeline: what each one may do, which prompt it gets, and how
 * a project can add or adjust roles with files in `.karigar/agents/`.
 *
 * Rule that keeps this safe: a role file can only take permissions AWAY from the
 * built-in role it is based on. A downloaded project must never be able to give
 * the Reviewer a shell or let the Developer write tests.
 */
import * as z from 'zod';
import { renderTemplate } from '../agent/prompts';
import type { FileSystemPort } from '../ports';
import ARCHITECT from '../prompts/architect.md';
import DEVELOPER from '../prompts/developer.md';
import PLANNER from '../prompts/planner.md';
import REVIEWER from '../prompts/reviewer.md';
import SUMMARIZER from '../prompts/summarizer.md';
import TESTER from '../prompts/tester.md';
import { confine } from '../safety/confinement';
import { parseFrontMatter } from './frontMatter';
import { ROLE_NAMES, type RoleName } from './types';

export type WriteScope = 'none' | 'tests' | 'source';

export interface RoleProfile {
  /** Built-in names, or the file name of a custom role. */
  name: string;
  /** The built-in role whose permissions limit this one. */
  base: RoleName;
  description: string;
  /** Prompt text with {{blanks}}. */
  prompt: string;
  /** Tool names offered. Never more than the base role has. */
  tools: string[];
  writeScope: WriteScope;
  /** A key of `karigar.models`; empty means the default model. */
  modelProfileKey?: string;
  maxIterations: number;
  builtin: boolean;
}

const READ_TOOLS = [
  'read_file',
  'list_files',
  'search_files',
  'ask_followup_question',
  'attempt_completion',
];
const WRITE_TOOLS = ['write_file', 'edit_file', 'create_document', 'execute_command'];
const text = (value: string) => value.replace(/\r\n/g, '\n');

const DEFINITIONS: Record<
  RoleName,
  Omit<RoleProfile, 'name' | 'base' | 'builtin'> & { variables: string[] }
> = {
  planner: {
    description: 'Splits the requirement into small tasks. Reads only.',
    prompt: text(PLANNER),
    tools: READ_TOOLS,
    writeScope: 'none',
    maxIterations: 15,
    variables: ['requirement'],
  },
  architect: {
    description: 'Designs one task: files, interfaces, edge cases, tests. Reads only.',
    prompt: text(ARCHITECT),
    tools: READ_TOOLS,
    writeScope: 'none',
    maxIterations: 15,
    variables: [
      'requirement',
      'task_title',
      'task_description',
      'done_when',
      'test_command',
    ],
  },
  tester: {
    description: 'Writes the tests first. May change test files only.',
    prompt: text(TESTER),
    tools: [...READ_TOOLS, ...WRITE_TOOLS],
    writeScope: 'tests',
    maxIterations: 25,
    variables: [
      'task_title',
      'task_description',
      'done_when',
      'architect_plan',
      'test_command',
    ],
  },
  developer: {
    description: 'Writes the code. May not change test files.',
    prompt: text(DEVELOPER),
    tools: [...READ_TOOLS, ...WRITE_TOOLS],
    writeScope: 'source',
    maxIterations: 30,
    variables: [
      'task_title',
      'task_description',
      'done_when',
      'architect_plan',
      'attempt',
      'max_attempts',
      'feedback',
      'test_command',
    ],
  },
  reviewer: {
    description: 'Checks the change against the task. Reads only.',
    prompt: text(REVIEWER),
    tools: READ_TOOLS,
    writeScope: 'none',
    maxIterations: 15,
    variables: ['task_title', 'done_when', 'verify_output', 'warnings', 'diff'],
  },
  summarizer: {
    description: 'Explains the result in simple words. Needs no tools.',
    prompt: text(SUMMARIZER),
    tools: ['attempt_completion'],
    writeScope: 'none',
    maxIterations: 4,
    variables: [
      'requirement',
      'verdict',
      'task_table',
      'retries',
      'verify_output',
      'files_changed',
      'warnings',
    ],
  },
};

/** Every blank a role prompt may use. */
export const KNOWN_VARIABLES: readonly string[] = [
  ...new Set(Object.values(DEFINITIONS).flatMap((d) => d.variables)),
];

export function defaultRoles(): Record<RoleName, RoleProfile> {
  const entries = ROLE_NAMES.map((name) => {
    const rest = { ...DEFINITIONS[name], variables: undefined };
    delete rest.variables;
    const profile: RoleProfile = {
      ...rest,
      tools: [...rest.tools],
      name,
      base: name,
      builtin: true,
    };
    return [name, profile] as const;
  });
  return Object.fromEntries(entries) as Record<RoleName, RoleProfile>;
}

const blanksIn = (prompt: string) => [
  ...new Set([...prompt.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1] ?? '')),
];

/** Fills the blanks. A blank with no value becomes "(none)". */
export function renderRolePrompt(
  profile: RoleProfile,
  values: Readonly<Record<string, string>>,
): string {
  const filled: Record<string, string> = {};
  for (const name of blanksIn(profile.prompt)) filled[name] = values[name] ?? '(none)';
  return renderTemplate(profile.prompt, filled);
}

/**
 * What to hand to an AgentSession so the role's limits are enforced by code:
 * `role` picks the tool kinds and the write guard, `allowedTools` narrows them.
 */
export function sessionOptionsFor(profile: RoleProfile): {
  role: string;
  allowedTools: string[];
  maxIterations: number;
  roleInstructions: string;
} {
  const role =
    profile.writeScope === 'none'
      ? profile.builtin && profile.base !== 'developer' && profile.base !== 'tester'
        ? profile.base
        : 'reviewer'
      : profile.writeScope === 'tests'
        ? 'tester'
        : 'developer';
  return {
    role,
    allowedTools: [...profile.tools],
    maxIterations: profile.maxIterations,
    roleInstructions: profile.description,
  };
}

// ---- custom roles ------------------------------------------------------------

const DIRECTORY = '.karigar/agents';
const MAX_FILES = 30;
const MAX_FILE_BYTES = 32 * 1024;
const MAX_PROMPT_CHARS = 16_000;
const RESERVED = new Set(['default', 'agent', 'ask']);
const NAME = /^[a-z][a-z0-9_-]{0,31}$/;

const fileSchema = z.strictObject({
  name: z.string().optional(),
  base: z.enum(ROLE_NAMES).optional(),
  description: z.string().max(300).optional(),
  tools: z.array(z.string().max(60)).max(20).optional(),
  writeScope: z.enum(['none', 'tests', 'source']).optional(),
  model: z
    .string()
    .regex(/^[\w:./-]{1,200}$/, 'a model profile key')
    .optional(),
  maxIterations: z.number().int().min(1).max(100).optional(),
});

export interface LoadedRoles {
  roles: Record<string, RoleProfile>;
  /** Friendly notes about files that were skipped. */
  problems: string[];
}

function describe(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'not valid';
  if (issue.code === 'unrecognized_keys') {
    const names = issue.keys.join(', ');
    return `unknown setting ${names}. Allowed: name, base, description, tools, writeScope, model, maxIterations`;
  }
  return `${issue.path.join('.') || 'settings'}: ${issue.message}`;
}

/** Builds one profile from a file, or says what is wrong with it. */
export function buildRole(
  fileName: string,
  source: string,
  defaults: Record<RoleName, RoleProfile> = defaultRoles(),
): { ok: true; profile: RoleProfile } | { ok: false; problem: string } {
  const bad = (problem: string) => ({
    ok: false as const,
    problem: `${fileName}: ${problem}`,
  });
  const name = fileName.replace(/\.md$/i, '');
  if (!NAME.test(name) || RESERVED.has(name)) {
    return bad(
      'the file name must be lower case letters, digits, "-" or "_" (up to 32), and not "default", "agent" or "ask".',
    );
  }
  const front = parseFrontMatter(source);
  if (!front.ok) return bad(front.error);
  const parsed = fileSchema.safeParse(front.data);
  if (!parsed.success) return bad(describe(parsed.error));
  const given = parsed.data;
  if (given.name !== undefined && given.name !== name) {
    return bad(
      `"name" says "${given.name}" but the file is called "${name}". Remove "name" or rename the file.`,
    );
  }
  const isOverride = (ROLE_NAMES as readonly string[]).includes(name);
  if (isOverride && given.base !== undefined && given.base !== name) {
    return bad(`"${name}" is a built-in role, so its base is itself.`);
  }
  const base: RoleName = isOverride ? (name as RoleName) : (given.base ?? 'reviewer');
  const parent = defaults[base];

  const writeScope = given.writeScope ?? parent.writeScope;
  if (writeScope !== 'none' && writeScope !== parent.writeScope) {
    return bad(
      `"writeScope: ${writeScope}" is not allowed: the ${base} role has "${parent.writeScope}", and a role file can only keep that or use "none".`,
    );
  }

  const wanted = given.tools ?? parent.tools;
  const extra = wanted.find((tool) => !parent.tools.includes(tool));
  if (extra) {
    return bad(
      `the tool "${extra}" is not available to the ${base} role. Allowed: ${parent.tools.join(', ')}.`,
    );
  }
  const tools = [...new Set([...wanted, 'attempt_completion'])];
  const writer = tools.find((tool) => WRITE_TOOLS.includes(tool));
  if (writeScope === 'none' && writer) {
    return bad(`"${writer}" cannot be used when writeScope is none.`);
  }

  const prompt = front.body || (isOverride ? parent.prompt : '');
  if (!prompt) return bad('a new role needs a prompt: write it below the "---" block.');
  if (prompt.length > MAX_PROMPT_CHARS)
    return bad(`the prompt is longer than ${MAX_PROMPT_CHARS} characters.`);
  const unknown = blanksIn(prompt).filter((v) => !KNOWN_VARIABLES.includes(v));
  if (unknown.length) {
    return bad(
      `the prompt uses {{${unknown.join('}}, {{')}}}, which is not a known blank. Known: ${KNOWN_VARIABLES.join(', ')}.`,
    );
  }

  return {
    ok: true,
    profile: {
      name,
      base,
      description: given.description ?? parent.description,
      prompt,
      tools,
      writeScope,
      ...(given.model && { modelProfileKey: given.model }),
      maxIterations: given.maxIterations ?? parent.maxIterations,
      builtin: false,
    },
  };
}

/**
 * The built-in roles plus the ones in `.karigar/agents/*.md`. A bad file is skipped
 * with a note; it never stops the others or the pipeline.
 */
export async function loadRoles(options: {
  fs: FileSystemPort;
  root: string;
  /** Required on purpose: false (an untrusted folder) means the files are not even read. */
  trusted: boolean;
  platform?: NodeJS.Platform;
}): Promise<LoadedRoles> {
  const { fs, root, platform, trusted } = options;
  const roles: Record<string, RoleProfile> = { ...defaultRoles() };
  const problems: string[] = [];
  let names: string[];
  try {
    const folder = await confine(fs, root, DIRECTORY, { platform });
    if ((await fs.stat(folder.absolute))?.type !== 'directory')
      return { roles, problems };
    if (!trusted) {
      // A folder you have not trusted must not change how the team works.
      problems.push(
        `${DIRECTORY} was ignored because this folder is not trusted. The built-in roles are used.`,
      );
      return { roles, problems };
    }
    const entries = await fs.readDirectory(folder.absolute);
    names = entries
      .filter((e) => e.type === 'file' && !e.isSymlink && /\.md$/i.test(e.name))
      .map((e) => e.name)
      .sort();
  } catch {
    return { roles, problems };
  }
  if (names.length > MAX_FILES) {
    problems.push(
      `${DIRECTORY} holds more than ${MAX_FILES} role files; only the first ${MAX_FILES} are read.`,
    );
  }
  const defaults = defaultRoles();
  for (const name of names.slice(0, MAX_FILES)) {
    const shown = `${DIRECTORY}/${name}`;
    try {
      const file = await confine(fs, root, shown, { platform });
      const info = await fs.stat(file.absolute);
      if (!info || info.type !== 'file') continue;
      if (info.size > MAX_FILE_BYTES) {
        problems.push(`${shown}: the file is over 32 KB.`);
        continue;
      }
      const data = await fs.readFile(file.absolute);
      const source = new TextDecoder('utf-8', { fatal: true }).decode(data);
      const built = buildRole(name, source, defaults);
      if (built.ok) roles[built.profile.name] = built.profile;
      else problems.push(`${DIRECTORY}/${built.problem}`);
    } catch {
      problems.push(`${shown}: the file could not be read as UTF-8 text.`);
    }
  }
  return { roles, problems };
}
