/**
 * The developer-only demo pipeline: a whole run with no API key. Every role is a
 * scripted FakeProvider, and the test command is scripted too (it fails once, then
 * passes), so nothing is run and nothing leaves the machine. Files are written only
 * into the demo folder, and each write still waits for the person's approval.
 */
import { ContextManager } from '../core/agent/context';
import { defaultRoles } from '../core/pipeline/roles';
import { createPlanner, createPlannerSession } from '../core/pipeline/planner';
import type { RoleDeps } from '../core/pipeline/roleRunner';
import { FakeProvider, type FakeStep } from '../core/providers/fake';
import type { TerminalPort, TerminalResult } from '../core/ports';
import { createToolRegistry } from '../core/tools';
import type { AgentEvent, StreamEvent } from '../core/types';
import { ChatApproval } from './approval';
import type { BuildPipeline } from './pipelineController';
import type { SessionDeps } from './sessionAgent';

export { DEMO_REQUIREMENT } from './ids';

const TEST_FILE = 'src/sum.test.ts';
const CODE_FILE = 'src/sum.ts';

const call = (name: string, input: unknown, n: number): StreamEvent => ({
  type: 'tool_call',
  id: `demo-call-${n}`,
  name,
  input,
});

const PLAN = JSON.stringify({
  test_command: 'npm test',
  language: 'TypeScript',
  tasks: [
    {
      title: 'Add a sum function',
      description: 'Write sum(a, b) that adds two numbers.',
      done_when: ['sum(1, 2) returns 3'],
      files_hint: [CODE_FILE],
    },
  ],
  risks: ['This is a scripted demo: no AI model is called.'],
});

/** What every role says, in the order the pipeline asks them. */
export function demoTurns(): FakeStep[][] {
  let n = 0;
  const finish = (summary: string): FakeStep[] => [
    call('attempt_completion', { summary }, ++n),
  ];
  const write = (path: string, content: string): FakeStep[] => [
    call('write_file', { path, content }, ++n),
  ];
  const developer = (code: string): FakeStep[][] => [
    write(CODE_FILE, code),
    finish('DEV_DONE'),
  ];
  return [
    finish(PLAN),
    finish(`FILES\n- ${CODE_FILE}`),
    write(TEST_FILE, 'test("sum adds", () => {});\n'),
    finish(`TESTS_WRITTEN: ${TEST_FILE}\nEXPECTED_FAILURES: sum is missing`),
    // The first try is wrong on purpose, so you can see a failed test run and the retry.
    ...developer('export const sum = (a: number, b: number) => a - b;\n'),
    ...developer('export const sum = (a: number, b: number) => a + b;\n'),
    finish('VERDICT: APPROVE'),
  ];
}

const FAIL = { output: 'Tests  1 failed (1)', exitCode: 1 };
const PASS = { output: 'Tests  1 passed (1)', exitCode: 0 };

/** Test runs in order: before the Developer, after the wrong try, after the fix, final. */
export const demoTestRuns = (): Partial<TerminalResult>[] => [FAIL, FAIL, PASS, PASS];

class ScriptedTerminal implements TerminalPort {
  constructor(private readonly script: Partial<TerminalResult>[]) {}
  async run(request: Parameters<TerminalPort['run']>[0]): Promise<TerminalResult> {
    if (request.signal?.aborted)
      return { exitCode: null, output: '', timedOut: false, aborted: true };
    const next = this.script.shift() ?? PASS;
    if (next.output) request.onOutput?.(next.output);
    return { exitCode: 0, output: '', timedOut: false, aborted: false, ...next };
  }
}

export function createDemoBuild(deps: SessionDeps): BuildPipeline {
  return async ({ store, gates, onEvent }) => {
    // Its own folder, apart from the files of the chat demo.
    const root = `${deps.demoRoot}/pipeline`;
    await deps.fs.createDirectory(root);
    const provider = new FakeProvider(demoTurns());
    const approval = new ChatApproval({
      // Always asks: the demo is for seeing the cards.
      settings: () => ({ writes: false, safeCommands: false }),
      emit: onEvent,
      viewer: deps.viewer,
      log: deps.log,
    });
    const session: RoleDeps['session'] = {
      provider,
      model: 'demo',
      context: new ContextManager({
        caps: () => provider.capabilities(),
        summarizer: { provider, model: 'demo' },
      }),
      registry: createToolRegistry(),
      tools: {
        fs: deps.fs,
        root,
        platform: deps.platform,
        approval,
        terminal: new ScriptedTerminal(demoTestRuns()),
        commands: { autoApproveSafe: false, timeoutSec: 120 },
      },
    };
    let checkpoints = 0;
    return {
      approvals: approval,
      deps: {
        store,
        gates,
        planner: createPlanner(createPlannerSession({ ...session, onEvent })),
        roles: defaultRoles(),
        roleDeps: (emit: (event: AgentEvent) => void): RoleDeps => ({
          session,
          onEvent: emit,
        }),
        findTestCommand: async () => 'npm test',
        maxRetries: 2,
        checkpoints: {
          // Pretend save points: the demo changes only its own folder.
          snapshot: async () => ({ id: `demo-checkpoint-${++checkpoints}` }),
        },
        restore: async () => {},
        onEvent,
      },
    };
  };
}
