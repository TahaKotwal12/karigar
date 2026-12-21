import { describe, expect, it, vi } from 'vitest';
import { EventBus } from '../../../src/core/events';

type Event = { type: 'a'; n: number } | { type: 'b'; s: string };

describe('events', () => {
  it('delivers events in order when subscribed', () => {
    const bus = new EventBus<Event>(vi.fn());
    const seen: Event[] = [];
    bus.subscribe((e) => seen.push(e));

    bus.emit({ type: 'a', n: 1 });
    bus.emit({ type: 'b', s: 'x' });

    expect(seen.map((e) => e.type)).toEqual(['a', 'b']);
  });

  it('delivers only the chosen type when subscribed with on', () => {
    const bus = new EventBus<Event>(vi.fn());
    const seen: number[] = [];
    bus.on('a', (e) => seen.push(e.n));

    bus.emit({ type: 'b', s: 'x' });
    bus.emit({ type: 'a', n: 2 });

    expect(seen).toEqual([2]);
  });

  it('stops delivering when unsubscribed', () => {
    const bus = new EventBus<Event>(vi.fn());
    const listener = vi.fn();
    const unsubscribe = bus.subscribe(listener);

    unsubscribe();
    unsubscribe();
    bus.emit({ type: 'a', n: 1 });

    expect(listener).not.toHaveBeenCalled();
  });

  it('keeps each subscription separate when one function subscribes twice', () => {
    const bus = new EventBus<Event>(vi.fn());
    const listener = vi.fn();
    const first = bus.subscribe(listener);
    bus.subscribe(listener);

    first();
    bus.emit({ type: 'a', n: 1 });

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('still reaches other listeners when one throws', () => {
    const onError = vi.fn();
    const bus = new EventBus<Event>(onError);
    const second = vi.fn();
    bus.subscribe(() => {
      throw new Error('boom');
    });
    bus.subscribe(second);

    bus.emit({ type: 'a', n: 1 });

    expect(second).toHaveBeenCalled();
    expect(onError).toHaveBeenCalledOnce();
  });

  it('does not call a listener added during the same emit', () => {
    const bus = new EventBus<Event>(vi.fn());
    const late = vi.fn();
    bus.subscribe(() => bus.subscribe(late));

    bus.emit({ type: 'a', n: 1 });

    expect(late).not.toHaveBeenCalled();
  });
});

describe('events ordering and failures', () => {
  it('gives every listener the same order when one emits inside a handler', () => {
    const bus = new EventBus<Event>(vi.fn());
    const seen: string[] = [];
    bus.on('a', () => bus.emit({ type: 'b', s: 'nested' }));
    bus.subscribe((e) => seen.push(e.type));

    bus.emit({ type: 'a', n: 1 });

    expect(seen).toEqual(['a', 'b']);
  });

  it('keeps going when the error handler itself throws', () => {
    const bus = new EventBus<Event>(() => {
      throw new Error('handler');
    });
    const second = vi.fn();
    bus.subscribe(() => {
      throw new Error('listener');
    });
    bus.subscribe(second);

    expect(() => bus.emit({ type: 'a', n: 1 })).not.toThrow();
    expect(second).toHaveBeenCalled();
  });

  it('reports the failure when an async listener rejects', async () => {
    const onError = vi.fn();
    const bus = new EventBus<Event>(onError);
    bus.subscribe(async () => {
      throw new Error('later');
    });

    bus.emit({ type: 'a', n: 1 });

    await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
  });
});
