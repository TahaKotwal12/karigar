import { AbortedError } from '../../src/core/errors';
import type {
  ApprovalDecision,
  ApprovalPort,
  ApprovalRequest,
} from '../../src/core/ports';

/** 'pending' waits until the request is aborted. */
type Step = ApprovalDecision | 'pending';

export class FakeApproval implements ApprovalPort {
  readonly requests: ApprovalRequest[] = [];
  private readonly script: Step[];

  constructor(script: Step[]) {
    this.script = [...script];
  }

  async request(
    request: ApprovalRequest,
    signal?: AbortSignal,
  ): Promise<ApprovalDecision> {
    if (signal?.aborted) throw new AbortedError();
    this.requests.push(request);
    const next = this.script.shift();
    if (!next) throw new Error(`FakeApproval: no scripted decision for ${request.kind}`);
    if (next === 'pending') {
      return new Promise((_, reject) => {
        signal?.addEventListener('abort', () => reject(new AbortedError()), {
          once: true,
        });
      });
    }
    return next;
  }
}
