import { ContextManager } from '../../../src/core/agent/context';
import { AgentSession, type SessionOptions } from '../../../src/core/agent/loop';
import { FakeProvider, type FakeStep } from '../../../src/core/providers/fake';
import type { ApprovalDecision } from '../../../src/core/ports';
import { createToolRegistry } from '../../../src/core/tools';
import type { AgentEvent, ModelCaps, StreamEvent } from '../../../src/core/types';
import { FakeApproval } from '../../fakes/fakeApproval';
import { FakeTerminal } from '../../fakes/fakeTerminal';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';

export const say = (text: string): StreamEvent => ({ type: 'text_delta', text });

let calls = 0;
export const call = (name: string, input: unknown): StreamEvent => ({
  type: 'tool_call',
  id: `call-${++calls}`,
  name,
  input,
});

export const done = (summary = 'All done.') => [call('attempt_completion', { summary })];

export interface World {
  files?: Record<string, string>;
  decisions?: (ApprovalDecision | 'pending')[];
  commands?: ConstructorParameters<typeof FakeTerminal>[0];
  caps?: Partial<ModelCaps>;
  options?: Partial<SessionOptions>;
}

export function world(turns: FakeStep[][], extra: World = {}) {
  const fs = new InMemoryFileSystem(
    Object.fromEntries(
      Object.entries(extra.files ?? {}).map(([path, text]) => [`/ws/${path}`, text]),
    ),
  );
  void fs.createDirectory('/ws');
  const provider = new FakeProvider(turns, { caps: extra.caps });
  const approval = new FakeApproval(extra.decisions ?? []);
  const terminal = new FakeTerminal(extra.commands ?? []);
  const events: AgentEvent[] = [];
  const session = new AgentSession({
    provider,
    model: 'fake-model',
    context: new ContextManager({
      caps: () => provider.capabilities(),
      summarizer: { provider, model: 'fake-model' },
    }),
    registry: createToolRegistry(),
    tools: { fs, root: '/ws', approval, terminal, platform: 'linux' },
    onEvent: (event) => events.push(event),
    // A test folder is a trusted one unless the test says otherwise.
    trusted: () => true,
    ...extra.options,
  });
  const run = (input: string, signal = new AbortController().signal) =>
    session.run(input, signal);
  const of = <T extends AgentEvent['type']>(type: T) =>
    events.filter((e): e is Extract<AgentEvent, { type: T }> => e.type === type);
  const read = async (path: string) =>
    new TextDecoder().decode(await fs.readFile(`/ws/${path}`));
  return { session, provider, approval, terminal, events, fs, run, of, read };
}
