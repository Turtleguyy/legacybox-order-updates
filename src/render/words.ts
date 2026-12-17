import { FORMAT_NOUN_FALLBACK, FORMAT_NOUNS } from '../rules.ts';
import type { ItemRef } from '../messages.ts';

/** "1 VHS tape", "3 VHS tapes", "2 items" (SPEC D8). */
export function countNoun(n: number, format: string): string {
  const [one, many] = FORMAT_NOUNS[format] ?? FORMAT_NOUN_FALLBACK;
  return `${n} ${n === 1 ? one : many}`;
}

/** "a, b and c" */
export function joinList(parts: string[]): string {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

/** An item's name for a list: its label, or "1 VHS tape". */
export function itemName(item: ItemRef): string {
  return item.label || countNoun(1, item.format);
}

/** "order #1042" */
export function orderName(orderId: string): string {
  return `order #${orderId.replace(/^ord_/, '')}`;
}
