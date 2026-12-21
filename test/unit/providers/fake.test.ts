import { describe, expect, it } from 'vitest';
import { AbortedError, ConfigError, RateLimitError } from '../../../src/core/errors';
import { FakeProvider } from '../../../src/core/providers/fake';
import { ProviderRegistry } from '../../../src/core/providers/registry';
import type { ChatRequest } from '../../../src/core/providers/types';
import type { StreamEvent } from '../../../src/core/types';

const request: ChatRequest = { model: 'm', messages: [] };
const signal = () => new AbortController().signal;

async function collect(stream: AsyncIterable<StreamEvent>) {
  const events: StreamEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

describe('FakeProvider', () => {
  it('plays one turn per call and adds done', async () => {
    const provider = new FakeProvider([
      [{ type: 'tool_call', id: '1', name: 'read_file', input: { path: 'a' } }],
      [
        { type: 'text_delta', text: 'ok' },
        { type: 'usage', in: 3, out: 1 },
      ],
    ]);

    const first = await collect(provider.stream(request, signal()));
    const second = await collect(provider.stream(request, signal()));

    expect(first.at(-1)).toEqual({ type: 'done', stopReason: 'tool_use' });
    expect(second.map((e) => e.type)).toEqual(['text_delta', 'usage', 'done']);
    expect(provider.requests).toHaveLength(2);
  });

  it('records a copy of each request', async () => {
    const provider = new FakeProvider([[]]);
    const mutable: ChatRequest = { model: 'm', messages: [] };

    await collect(provider.stream(mutable, signal()));
    mutable.messages.push({ role: 'user', content: [] });

    expect(provider.requests[0]?.messages).toEqual([]);
  });

  it('throws the scripted error', async () => {
    const provider = new FakeProvider([[{ type: 'error', error: new RateLimitError() }]]);

    await expect(collect(provider.stream(request, signal()))).rejects.toBeInstanceOf(
      RateLimitError,
    );
  });

  it('stops during a delay when aborted', async () => {
    const controller = new AbortController();
    const provider = new FakeProvider([[{ type: 'delay', ms: 60_000 }]]);
    const run = collect(provider.stream(request, controller.signal));
    controller.abort();

    await expect(run).rejects.toBeInstanceOf(AbortedError);
  });

  it('fails loudly when the script runs out', async () => {
    const run = collect(new FakeProvider([]).stream(request, signal()));

    await expect(run).rejects.toThrow('no scripted turn');
  });
});

describe('ProviderRegistry', () => {
  const config = { id: 'p', baseUrl: 'http://localhost' };

  it('creates a provider from a registered adapter', () => {
    const registry = new ProviderRegistry();
    registry.register('fake', () => new FakeProvider([]));

    expect(registry.create('fake', config)).toBeInstanceOf(FakeProvider);
    expect(registry.adapters()).toEqual(['fake']);
  });

  it('throws ConfigError when the adapter is unknown', () => {
    expect(() => new ProviderRegistry().create('nope', config)).toThrow(ConfigError);
  });

  it('throws when an adapter is registered twice', () => {
    const registry = new ProviderRegistry();
    registry.register('fake', () => new FakeProvider([]));

    expect(() => registry.register('fake', () => new FakeProvider([]))).toThrow(
      ConfigError,
    );
  });
});
