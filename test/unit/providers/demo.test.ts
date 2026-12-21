import { describe, expect, it } from 'vitest';
import { DemoProvider } from '../../../src/core/providers/demo';

describe('DemoProvider', () => {
  const first = async (messages: Parameters<DemoProvider['stream']>[0]['messages']) => {
    for await (const event of provider.stream(
      { model: 'demo', messages },
      new AbortController().signal,
    )) {
      if (event.type === 'tool_call') return event.name;
    }
    return undefined;
  };
  const provider = new DemoProvider(0);

  it('starts the script again when a new user message arrives', async () => {
    const user = [
      { role: 'user' as const, content: [{ type: 'text' as const, text: 'x' }] },
    ];

    expect(await first(user)).toBe('list_files');
    expect(await first(user)).toBe('list_files');
    // A Stop can leave a new message sharing a turn with an old tool result.
    const merged = [
      {
        role: 'user' as const,
        content: [
          { type: 'tool_result' as const, toolUseId: 'a', content: '', isError: false },
          { type: 'text' as const, text: 'again' },
        ],
      },
    ];
    expect(await first(merged)).toBe('list_files');
  });
});
