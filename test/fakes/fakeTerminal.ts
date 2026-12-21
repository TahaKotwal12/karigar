import type { TerminalPort, TerminalRequest, TerminalResult } from '../../src/core/ports';

/** 'pending' runs until the request is aborted. */
type Step = Partial<TerminalResult> | 'pending';

const ABORTED: TerminalResult = {
  exitCode: null,
  output: '',
  timedOut: false,
  aborted: true,
};

export class FakeTerminal implements TerminalPort {
  readonly requests: TerminalRequest[] = [];
  private readonly script: Step[];

  constructor(script: Step[]) {
    this.script = [...script];
  }

  async run(request: TerminalRequest): Promise<TerminalResult> {
    this.requests.push(request);
    if (request.signal?.aborted) {
      return ABORTED;
    }
    const next = this.script.shift();
    if (!next) throw new Error(`FakeTerminal: no scripted result for ${request.command}`);
    if (next === 'pending') {
      return new Promise((resolve) => {
        request.signal?.addEventListener('abort', () => resolve(ABORTED), { once: true });
      });
    }
    const result: TerminalResult = {
      exitCode: 0,
      output: '',
      timedOut: false,
      aborted: false,
      ...next,
    };
    if (result.output) request.onOutput?.(result.output);
    return result;
  }
}
