import type { Redact } from './errors';

// Strings under these names are hidden even if the redact hook misses them.
// Only strings are hidden, so numeric counts such as inputTokens stay visible.
const SENSITIVE_NAME =
  /(api|private)[-_]?key|authorization|cookie|secret|passw(or)?d|credential|tokens?$/i;
const HIDDEN = '[redacted]';

/** Returns a JSON-safe copy of `value` with every string passed through `redact`. */
export function redactValue(value: unknown, redact: Redact): unknown {
  const parents = new Set<object>();

  const visit = (item: unknown, hide: boolean): unknown => {
    if (typeof item === 'string') return hide ? HIDDEN : redact(item);
    if (typeof item === 'bigint' || typeof item === 'symbol') {
      return visit(String(item), hide);
    }
    if (typeof item === 'function') return '[function]';
    if (typeof item !== 'object' || item === null) return item;
    if (ArrayBuffer.isView(item) || item instanceof ArrayBuffer) return '[binary]';
    if (item instanceof Date) return item.toJSON();
    if (parents.has(item)) return '[circular]';

    parents.add(item);
    const copy = visitObject(item, hide);
    parents.delete(item);
    return copy;
  };

  const visitObject = (item: object, hide: boolean): unknown => {
    if (Array.isArray(item) || item instanceof Set) {
      return Array.from(item, (entry) => visit(entry, hide));
    }
    const keys =
      item instanceof Map
        ? [...item.keys()]
        : item instanceof Error
          ? // name, message, stack and cause are not enumerable on errors
            [...new Set(['name', 'message', 'stack', 'cause', ...Object.keys(item)])]
          : Object.keys(item);

    return Object.fromEntries(
      keys.map((key) => {
        const name = String(key);
        const hidden = hide || SENSITIVE_NAME.test(name);
        try {
          const entry: unknown =
            item instanceof Map ? item.get(key) : Reflect.get(item, name);
          return [redact(name), visit(entry, hidden)];
        } catch {
          return [redact(name), '[unreadable]'];
        }
      }),
    );
  };

  return visit(value, false);
}
