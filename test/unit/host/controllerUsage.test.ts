import { describe, expect, it } from 'vitest';
import type { AgentEvent, Usage } from '../../../src/core/types';
import { ChatController, type CreateAgent } from '../../../src/host/controller';
import type { ToWebview } from '../../../webview/src/protocol';

const meter = { in: 0, out: 0, estimated: false, costUsd: 0 };
const used = (usage: Usage, summary?: true): AgentEvent => ({
  type: 'usage',
  usage,
  meter: { total: meter, run: meter, spentUsd: 0 },
  ...(summary && { summary }),
});

async function run(events: AgentEvent[], window = 128_000) {
  const create: CreateAgent = (emit) => ({
    contextWindow: () => window,
    run: async () => events.forEach(emit),
  });
  const sent: ToWebview[] = [];
  const controller = new ChatController(create, { trusted: () => true });
  controller.attach((message) => sent.push(message));
  controller.receive({ type: 'send', text: 'hi' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const context = () =>
    sent.flatMap((m) => (m.type === 'status' || m.type === 'state' ? [m.context] : []));
  return { controller, sent, context };
}

describe('ChatController usage', () => {
  it('shows how full the window was at the last reply', async () => {
    const t = await run([used({ in: 900, out: 100 })]);

    expect(t.context().at(-1)).toEqual({ used: 1000, limit: 128_000 });
  });

  it('keeps that number when a summary call is counted', async () => {
    const t = await run([
      used({ in: 900, out: 100 }),
      used({ in: 50_000, out: 9 }, true),
    ]);

    expect(t.context().at(-1)).toEqual({ used: 1000, limit: 128_000 });
  });

  it('says the size is assumed when it is only the fallback', async () => {
    const t = await run([used({ in: 1, out: 1 })], 32_000);

    expect(t.context().at(-1)).toEqual({ used: 2, limit: 32_000, assumed: true });
  });

  it('forgets the number when a new chat starts', async () => {
    const t = await run([used({ in: 900, out: 100 })]);

    t.controller.receive({ type: 'new_chat' });

    expect(t.context().at(-1)).toBeUndefined();
  });
});
