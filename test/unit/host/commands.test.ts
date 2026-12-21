import { describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, () => unknown>();
vi.mock('vscode', () => ({
  commands: {
    registerCommand: (id: string, handler: () => unknown) => {
      handlers.set(id, handler);
      return { dispose: () => {} };
    },
  },
}));

const { registerCommands } = await import('../../../src/host/commands');
const { COMMAND_IDS } = await import('../../../src/host/ids');

describe('commands', () => {
  it('stops both the chat and a pipeline run when Stop is chosen', () => {
    const chat = { newChat: vi.fn(), stop: vi.fn() };
    const pipeline = { stop: vi.fn() };
    const nothing = () => {};
    registerCommands(
      {} as Parameters<typeof registerCommands>[0],
      chat,
      pipeline,
      nothing,
      nothing,
      nothing,
      nothing,
      {} as Parameters<typeof registerCommands>[7],
      {} as Parameters<typeof registerCommands>[8],
    );

    handlers.get(COMMAND_IDS.stop)?.();

    expect(chat.stop).toHaveBeenCalledOnce();
    expect(pipeline.stop).toHaveBeenCalledOnce();
  });
});
