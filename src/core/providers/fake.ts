import { AbortedError, type KarigarError } from '../errors';
import type { ModelCaps, StreamEvent } from '../types';
import { sleep } from './retry';
import type { ChatRequest, ConnectionResult, LLMProvider, ModelInfo } from './types';

export type FakeStep =
  StreamEvent | { type: 'error'; error: KarigarError } | { type: 'delay'; ms: number };

export interface FakeProviderOptions {
  caps?: Partial<ModelCaps>;
  models?: ModelInfo[];
  connection?: ConnectionResult;
}

/**
 * A scripted model for tests and the no-API-key demo. Each call to `stream` plays
 * the next turn; `done` is added when the turn has none.
 */
export class FakeProvider implements LLMProvider {
  readonly id = 'fake';
  readonly requests: ChatRequest[] = [];
  private readonly turns: FakeStep[][];

  constructor(
    turns: FakeStep[][],
    private readonly options: FakeProviderOptions = {},
  ) {
    this.turns = [...turns];
  }

  capabilities(): ModelCaps {
    return {
      contextWindow: 32_000,
      maxOutput: 4096,
      nativeTools: true,
      vision: false,
      reasoning: false,
      ...this.options.caps,
    };
  }

  async *stream(request: ChatRequest, signal: AbortSignal): AsyncGenerator<StreamEvent> {
    this.requests.push(structuredClone(request));
    const turn = this.turns.shift();
    if (!turn) throw new Error('FakeProvider: no scripted turn left');

    let calledTool = false;
    let finished = false;
    for (const step of turn) {
      if (signal.aborted) throw new AbortedError();
      if (step.type === 'delay') {
        await sleep(step.ms, signal);
        continue;
      }
      if (step.type === 'error') throw step.error;
      calledTool ||= step.type === 'tool_call';
      finished ||= step.type === 'done';
      yield step;
    }
    if (signal.aborted) throw new AbortedError();
    if (!finished) yield { type: 'done', stopReason: calledTool ? 'tool_use' : 'end' };
  }

  async listModels(): Promise<ModelInfo[]> {
    return this.options.models ?? [{ id: 'fake-model' }];
  }

  async testConnection(): Promise<ConnectionResult> {
    return this.options.connection ?? { ok: true };
  }
}
