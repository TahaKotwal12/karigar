/** A returned promise is watched for rejection. */
type Listener<E> = (event: E) => unknown;

/**
 * A small typed publish/subscribe bus. One bad listener never blocks the others,
 * and every listener sees events in the same order.
 */
export class EventBus<E extends { type: string }> {
  private readonly subscriptions = new Set<{ listener: Listener<E> }>();
  private readonly queue: E[] = [];
  private emitting = false;

  /** The handler is required so that failures are never silently lost. */
  constructor(private readonly onListenerError: (error: unknown) => void) {}

  /** Returns a function that unsubscribes. */
  subscribe(listener: Listener<E>): () => void {
    const subscription = { listener };
    this.subscriptions.add(subscription);
    return () => {
      this.subscriptions.delete(subscription);
    };
  }

  on<T extends E['type']>(
    type: T,
    listener: Listener<Extract<E, { type: T }>>,
  ): () => void {
    return this.subscribe((event) => {
      if (event.type === type) return listener(event as Extract<E, { type: T }>);
    });
  }

  emit(event: E): void {
    this.queue.push(event);
    // An emit from inside a listener waits until the current event reaches everyone.
    if (this.emitting) return;
    this.emitting = true;
    for (let next = this.queue.shift(); next; next = this.queue.shift()) {
      this.deliver(next);
    }
    this.emitting = false;
  }

  private deliver(event: E): void {
    // Copy first so listeners added while emitting wait for the next event.
    for (const { listener } of [...this.subscriptions]) {
      try {
        const result = listener(event);
        if (result instanceof Promise) result.catch((error) => this.report(error));
      } catch (error) {
        this.report(error);
      }
    }
  }

  private report(error: unknown): void {
    try {
      this.onListenerError(error);
    } catch {
      // Nothing left to tell; the other listeners must still run.
    }
  }
}
