/** The list on screen. The host keeps the same list, to refill a rebuilt view. */
import type { Item, ToWebview } from '../protocol';

export type { Item };

export function applyUpdate(items: Item[], update: ToWebview): Item[] {
  switch (update.type) {
    case 'state':
      return [...update.items];
    case 'item': {
      const at = items.findIndex((item) => item.id === update.item.id);
      if (at < 0) return [...items, update.item];
      return items.map((item, i) => (i === at ? update.item : item));
    }
    case 'append':
      return items.map((item) =>
        item.id === update.id && item.kind === 'message'
          ? { ...item, text: item.text + update.text }
          : item,
      );
    case 'remove':
      return items.filter((item) => item.id !== update.id);
    case 'running':
    case 'status':
    case 'files':
    case 'sessions':
    case 'rejected':
    case 'held_pictures':
    case 'compose':
    case 'mode_hint':
    case 'slash_commands':
      // The same list, so nothing downstream thinks something new arrived.
      return items;
  }
}
