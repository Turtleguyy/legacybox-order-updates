import { FORMAT_NOUN_FALLBACK, FORMAT_NOUNS } from '../rules.ts';
import type { ItemRef } from '../messages.ts';

/** "VHS tape" or "VHS tapes"; "item(s)" for an unknown format (SPEC D8). */
export function noun(format: string, many = false): string {
  const [one, plural] = FORMAT_NOUNS[format] ?? FORMAT_NOUN_FALLBACK;
  return many ? plural : one;
}

/** "1 VHS tape", "3 VHS tapes", "2 items". */
export function countNoun(n: number, format: string): string {
  return `${n} ${noun(format, n !== 1)}`;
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

/** An item in a subject line: “Wedding”, or "your VHS tape" when it has no label. */
export function quoted(i: ItemRef): string {
  return i.label ? `“${i.label}”` : `your ${noun(i.format)}`;
}
