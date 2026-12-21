import { ContextManager } from '../../../src/core/agent/context';
import { defaultRoles } from '../../../src/core/pipeline/roles';
import type { RoleDeps } from '../../../src/core/pipeline/roleRunner';
import {
  runTask,
  type TaskEngineDeps,
  type TaskOutcome,
} from '../../../src/core/pipeline/taskEngine';
import type { Task } from '../../../src/core/pipeline/types';
import { FakeProvider, type FakeStep } from '../../../src/core/providers/fake';
import type { TerminalPort, TerminalResult } from '../../../src/core/ports';
import { createToolRegistry } from '../../../src/core/tools';
import type { AgentEvent } from '../../../src/core/types';
import { FakeApproval } from '../../fakes/fakeApproval';
import { FakeTerminal } from '../../fakes/fakeTerminal';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';
import { call, done } from '../agent/loopSetup';

export const FAIL1 = { output: 'Tests  1 failed (1)', exitCode: 1 };
export const PASS1 = { output: 'Tests  1 passed (1)', exitCode: 0 };
export const TEST_FILE = 'src/sum.test.ts';

export const task: Task = {
  id: 't1',
  title: 'Add sum',
  description: 'Write sum(a, b).',
  doneWhen: ['sum(1, 2) returns 3'],
  filesHint: [],
  status: 'pending',
  attempts: 0,
};

// What each role says, in the order the pipeline asks them.
export const architect = () => [done('FILES\n- src/sum.ts')];
export const tester = () => [
  [call('write_file', { path: TEST_FILE, content: 'test' })],
  done(`TESTS_WRITTEN: ${TEST_FILE}\nEXPECTED_FAILURES: sum is missing`),
];
export const developer = (text = 'DEV_DONE') => [
  [call('write_file', { path: 'src/sum.ts', content: 'code' })],
  done(text),
];
export const reviewer = (text: string) => [done(text)];

export interface Options {
  turns: FakeStep[][];
  commands: Partial<TerminalResult>[];
  /** Decisions for approvals; by default everything is allowed. */
  decisions?: ConstructorParameters<typeof FakeApproval>[0];
  files?: Record<string, string>;
  terminal?: (fake: FakeTerminal, fs: InMemoryFileSystem) => TerminalPort;
  deps?: Partial<TaskEngineDeps>;
  signal?: AbortSignal;
  /** Starts from this task instead of a new one. */
  task?: Task;
}

export async function scenario(options: Options) {
  const fs = new InMemoryFileSystem(
    Object.fromEntries(
      Object.entries(options.files ?? {}).map(([p, t]) => [`/ws/${p}`, t]),
    ),
  );
  await fs.createDirectory('/ws');
  const provider = new FakeProvider(options.turns);
  const fake = new FakeTerminal(options.commands);
  const events: AgentEvent[] = [];
  const saved: Task[] = [];
  const roleDeps: RoleDeps = {
    session: {
      provider,
      model: 'fake-model',
      context: new ContextManager({
        caps: () => provider.capabilities(),
        summarizer: { provider, model: 'fake-model' },
      }),
      registry: createToolRegistry(),
      tools: {
        fs,
        root: '/ws',
        approval: new FakeApproval(
          options.decisions ?? Array.from({ length: 40 }, () => ({ approved: true })),
        ),
        terminal: options.terminal?.(fake, fs) ?? fake,
        env: { PATH: '/bin' },
        commands: { autoApproveSafe: false, timeoutSec: 120 },
        session: { sensitiveWritten: false },
        platform: 'linux',
      },
    },
    onEvent: (event) => events.push(event),
  };
  const outcome = await runTask(
    options.task ?? task,
    {
      roles: defaultRoles(),
      roleDeps,
      requirement: 'add a sum function',
      command: 'npm test',
      maxAttempts: 3,
      onTask: (t) => void saved.push(t),
      ...options.deps,
    },
    options.signal ?? new AbortController().signal,
  );
  /** The opening message of the nth session of a role (counting from 0). */
  const promptOf = (role: string, nth = 0) => {
    const starts = provider.requests.filter(
      (r) =>
        r.messages.length === 1 &&
        JSON.stringify(r.messages[0]).includes(`ROLE: ${role}.`),
    );
    return JSON.stringify(starts[nth]?.messages[0]);
  };
  return { outcome, events, saved, provider, fake, fs, promptOf };
}

export const statuses = (saved: Task[]) => saved.map((t) => t.status);
export const of = <T extends AgentEvent['type']>(events: AgentEvent[], type: T) =>
  events.filter((e): e is Extract<AgentEvent, { type: T }> => e.type === type);
export const passedOutcome = (o: TaskOutcome) => {
  if (o.status !== 'passed') throw new Error(`expected passed, got ${JSON.stringify(o)}`);
  return o;
};

/** Turns for several roles in a row; a role may be one turn or a list of turns. */
export function flat(...roles: unknown[]): FakeStep[][] {
  const out: FakeStep[][] = [];
  for (const role of roles) {
    const list = role as unknown[];
    if (list.length > 0 && Array.isArray(list[0])) out.push(...(list as FakeStep[][]));
    else out.push(list as FakeStep[]);
  }
  return out;
}
