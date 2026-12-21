import { ContextManager } from '../../../src/core/agent/context';
import type { GatePort } from '../../../src/core/pipeline/gates';
import { startRun, type OrchestratorDeps } from '../../../src/core/pipeline/orchestrator';
import { resumeRun } from '../../../src/core/pipeline/resume';
import { createPlanner, createPlannerSession } from '../../../src/core/pipeline/planner';
import type { RoleDeps } from '../../../src/core/pipeline/roleRunner';
import { defaultRoles } from '../../../src/core/pipeline/roles';
import { RunStore } from '../../../src/core/pipeline/runStore';
import type { Run } from '../../../src/core/pipeline/types';
import { FakeProvider, type FakeStep } from '../../../src/core/providers/fake';
import type { TerminalResult } from '../../../src/core/ports';
import { createToolRegistry } from '../../../src/core/tools';
import type { AgentEvent } from '../../../src/core/types';
import { FakeApproval } from '../../fakes/fakeApproval';
import { FakeTerminal } from '../../fakes/fakeTerminal';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';
import { done } from '../agent/loopSetup';

export {
  architect,
  developer,
  reviewer,
  tester,
  FAIL1,
  PASS1,
  flat,
} from './taskHarness';

export const planJson = (titles: string[], testCommand: string | null = 'npm test') =>
  JSON.stringify({
    test_command: testCommand,
    language: 'TypeScript',
    tasks: titles.map((title) => ({
      title,
      description: `Do ${title}.`,
      done_when: [`${title} works`],
      files_hint: [],
    })),
    risks: [],
  });

export const planTurn = (titles: string[], testCommand: string | null = 'npm test') => [
  done(planJson(titles, testCommand)),
];

type Decision = { action: string; [key: string]: unknown };
/** A decision may depend on the run as saved when the gate is shown. */
type Entry = Decision | 'abort' | ((ctx: { run: Run }) => Decision);

/** Answers each gate from a list; remembers what was asked. */
export class ScriptedGates implements GatePort {
  readonly asked: { kind: string; gate: unknown }[] = [];
  /** Set by the scenario: the run as saved on disk. */
  current: () => Promise<Run> = async () => {
    throw new Error('no run yet');
  };
  constructor(private readonly script: Entry[]) {}
  async ask(request: { gate: { kind: string } }): Promise<never> {
    this.asked.push({ kind: request.gate.kind, gate: request.gate });
    const next = this.script.shift();
    if (!next) throw new Error(`no scripted answer for the ${request.gate.kind} gate`);
    if (next === 'abort') {
      const { AbortedError } = await import('../../../src/core/errors');
      throw new AbortedError();
    }
    if (typeof next === 'function') return next({ run: await this.current() }) as never;
    return next as never;
  }
  get kinds() {
    return this.asked.map((a) => a.kind);
  }
}

export interface RunOptions {
  turns: FakeStep[][];
  commands: Partial<TerminalResult>[];
  gates: Entry[];
  command?: string | undefined;
  deps?: Partial<OrchestratorDeps>;
  signal?: AbortSignal;
  /** Reuse the disk of an earlier scenario (a restart of the program). */
  fs?: InMemoryFileSystem;
  /** Continue this saved run instead of starting a new one. */
  resume?: string;
  /** Simulates a crash: every save after this many saves fails, like a dead process. */
  crashAfterSaves?: number;
}

/** The agent pieces every role shares: provider, tools, a terminal that is only a script. */
export function makeSession(
  fs: InMemoryFileSystem,
  provider: FakeProvider,
  terminal: FakeTerminal,
): RoleDeps['session'] {
  return {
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
      approval: new FakeApproval(Array.from({ length: 80 }, () => ({ approved: true }))),
      terminal,
      env: { PATH: '/bin' },
      commands: { autoApproveSafe: false, timeoutSec: 120 },
      session: { sensitiveWritten: false },
      platform: 'linux',
    },
  };
}

export async function runScenario(options: RunOptions) {
  const fs = options.fs ?? new InMemoryFileSystem();
  if (!options.fs) await fs.createDirectory('/ws');
  const provider = new FakeProvider(options.turns);
  const terminal = new FakeTerminal(options.commands);
  const events: AgentEvent[] = [];
  const session = makeSession(fs, provider, terminal);
  const store = new RunStore(fs, '/storage');
  if (options.crashAfterSaves !== undefined) {
    let saves = 0;
    const real = store.save.bind(store);
    store.save = async (run) => {
      saves += 1;
      if (saves > (options.crashAfterSaves ?? 0)) throw new Error('crash');
      await real(run);
    };
  }
  const gates = new ScriptedGates(options.gates);
  gates.current = async () => {
    const [latest] = await store.list();
    if (!latest) throw new Error('no run saved');
    return latest;
  };
  const planner = createPlanner(
    createPlannerSession({ ...session, onEvent: (e) => events.push(e) }),
  );
  const checkpoints: string[] = [];
  const restored: string[] = [];
  const deps: OrchestratorDeps = {
    store,
    planner,
    gates,
    roles: defaultRoles(),
    roleDeps: (emit) => ({ session, onEvent: emit }),
    findTestCommand: async () => ('command' in options ? options.command : 'npm test'),
    checkpoints: {
      async snapshot(label) {
        checkpoints.push(label);
        return { id: `cp${checkpoints.length}` };
      },
    },
    restore: async (id) => void restored.push(id),
    onEvent: (e) => events.push(e),
    ...options.deps,
  };
  const signal = options.signal ?? new AbortController().signal;
  let crashed = false;
  let run: Run;
  try {
    run = options.resume
      ? await resumeRun(deps, options.resume, signal)
      : await startRun(deps, 'add a sum function', signal);
  } catch (error) {
    if (options.crashAfterSaves === undefined) throw error;
    crashed = true;
    run = (await new RunStore(fs, '/storage').list())[0] as Run;
  }
  const saved = (await new RunStore(fs, '/storage').load(run.id)).run;
  const logged = await new RunStore(fs, '/storage').events(run.id);
  return {
    run,
    crashed,
    saved,
    gates,
    events,
    logged,
    terminal,
    provider,
    checkpoints,
    restored,
    store,
    fs,
  };
}
