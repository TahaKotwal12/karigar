/**
 * The no-API-key demo: the same short scripted conversation for every message. It
 * looks around, asks to write a file and to run a command (each waits for the
 * user's approval) and sums up.
 */
import type { ModelCaps, StreamEvent } from '../types';
import { FakeProvider, type FakeStep } from './fake';
import type { ChatRequest, LLMProvider } from './types';

const SUMMARY = [
  '## Demo finished',
  '',
  'This was a **scripted** conversation: no AI model was called.',
  '',
  '- I listed your files',
  '- I asked to write a small file, which waited for your approval',
  '- I asked to run `git status`, which also waited for you',
  '',
  '```ts',
  'export const greet = (name: string) => `Hello, ${name}!`;',
  '```',
].join('\n');

function script(delayMs: number): FakeStep[][] {
  const say = (text: string): FakeStep[] =>
    (text.match(/\S+\s*/g) ?? []).flatMap((word): FakeStep[] => [
      { type: 'delay', ms: delayMs },
      { type: 'text_delta', text: word },
    ]);
  const turn = (text: string, id: string, name: string, input: unknown): FakeStep[] => [
    ...say(text),
    { type: 'tool_call', id, name, input },
    { type: 'usage', in: 900, out: 60, estimated: true },
  ];
  return [
    turn('First I will look at the files in this folder.', 'demo-1', 'list_files', {
      path: '.',
    }),
    turn('Now I will add a small file. Please check it.', 'demo-2', 'write_file', {
      path: 'karigar-demo.ts',
      content: 'export const demo = true;\n',
    }),
    turn('Last I will check what changed.', 'demo-3', 'execute_command', {
      command: 'git status',
    }),
    turn('Here is my report.', 'demo-4', 'attempt_completion', { summary: SUMMARY }),
  ];
}

export class DemoProvider implements LLMProvider {
  readonly id = 'demo';
  private fake = new FakeProvider([]);
  private left = 0;

  constructor(private readonly delayMs = 60) {}

  capabilities(): ModelCaps {
    return { ...this.fake.capabilities(), inputPricePerM: 0, outputPricePerM: 0 };
  }

  stream(request: ChatRequest, signal: AbortSignal): AsyncGenerator<StreamEvent> {
    // A new user message starts the script again, even after a Stop halfway.
    const last = request.messages.at(-1);
    const fresh = last?.content.at(-1)?.type !== 'tool_result';
    if (fresh || this.left === 0) {
      const turns = script(this.delayMs);
      this.left = turns.length;
      this.fake = new FakeProvider(turns);
    }
    this.left--;
    return this.fake.stream(request, signal);
  }

  listModels() {
    return this.fake.listModels();
  }

  testConnection() {
    return this.fake.testConnection();
  }
}
