import { readFileSync } from 'node:fs';
import { EVENT_RULES, type EventType } from './rules.ts';

export interface ItemData {
  itemId: string;
  format: string;
  /** Empty when the family didn't label the item. */
  label: string;
}

interface Base {
  eventId: string;
  orderId: string;
  customerId: string;
  /** Milliseconds since the epoch. */
  occurredAt: number;
}

export type OrderEvent = Base &
  (
    | { type: 'box_received' | 'box_shipped_back' | 'order_quality_checked' | 'order_ready' }
    | { type: 'items_counted'; counts: Record<string, number> }
    | { type: 'item_digitized'; item: ItemData }
    | { type: 'item_needs_attention'; item: ItemData; reason: string }
  );

/** An event as the system first saw it. */
export interface ArrivedEvent {
  event: OrderEvent;
  /** The latest `occurredAt` seen so far, this event included (SPEC D9). */
  arrivedAt: number;
  /** True when the event occurred before something already seen. */
  late: boolean;
}

export class EventFormatError extends Error {}

export function loadEvents(path: string | URL): OrderEvent[] {
  return parseEvents(JSON.parse(readFileSync(path, 'utf8')));
}

export function parseEvents(json: unknown): OrderEvent[] {
  if (!Array.isArray(json)) throw new EventFormatError('events: expected a JSON array');
  return json.map((raw, i) => parseEvent(raw, i));
}

function parseEvent(raw: unknown, index: number): OrderEvent {
  const id = isRecord(raw) && typeof raw.event_id === 'string' ? raw.event_id : undefined;
  const fail = (problem: string): never => {
    throw new EventFormatError(`events[${index}]${id ? ` (${id})` : ''}: ${problem}`);
  };
  if (!isRecord(raw)) return fail('expected an object');

  const str = (obj: Record<string, unknown>, key: string, where = ''): string => {
    const v = obj[key];
    if (typeof v !== 'string') return fail(`${where}${key} must be a string`);
    return v;
  };
  const nonEmpty = (obj: Record<string, unknown>, key: string, where = ''): string => {
    const v = str(obj, key, where);
    if (v === '') return fail(`${where}${key} must not be empty`);
    return v;
  };

  const occurredAtText = nonEmpty(raw, 'occurred_at');
  const occurredAt = Date.parse(occurredAtText);
  // Require an explicit zone so the instant is unambiguous.
  if (Number.isNaN(occurredAt) || !/(Z|[+-]\d\d:\d\d)$/.test(occurredAtText)) {
    fail(`occurred_at is not an ISO 8601 time with a zone: ${JSON.stringify(occurredAtText)}`);
  }

  const type = nonEmpty(raw, 'type');
  if (!Object.hasOwn(EVENT_RULES, type)) fail(`unknown type ${JSON.stringify(type)}`);
  const data = raw.data ?? {};
  if (!isRecord(data)) return fail('data must be an object');

  const base: Base = {
    eventId: nonEmpty(raw, 'event_id'),
    orderId: nonEmpty(raw, 'order_id'),
    customerId: nonEmpty(raw, 'customer_id'),
    occurredAt,
  };
  const item = (): ItemData => ({
    itemId: nonEmpty(data, 'item_id', 'data.'),
    format: nonEmpty(data, 'format', 'data.'),
    label: typeof data.label === 'string' ? data.label.trim() : '',
  });

  switch (type as EventType) {
    case 'items_counted': {
      const counts = data.counts;
      if (!isRecord(counts)) return fail('data.counts must be an object');
      for (const [format, n] of Object.entries(counts)) {
        if (!Number.isInteger(n) || (n as number) < 0) {
          fail(`data.counts.${format} must be a whole number`);
        }
      }
      return { ...base, type: 'items_counted', counts: counts as Record<string, number> };
    }
    case 'item_digitized':
      return { ...base, type: 'item_digitized', item: item() };
    case 'item_needs_attention':
      return { ...base, type: 'item_needs_attention', item: item(), reason: nonEmpty(data, 'reason', 'data.') };
    default:
      return { ...base, type: type as 'box_received' };
  }
}

export interface Deduped {
  unique: OrderEvent[];
  /** Every later copy of an event_id, in file order. */
  duplicates: { event: OrderEvent; identical: boolean }[];
}

/** Keeps the first event with each event_id (SPEC rule: never the same update twice). */
export function dedupe(events: OrderEvent[]): Deduped {
  const first = new Map<string, OrderEvent>();
  const unique: OrderEvent[] = [];
  const duplicates: Deduped['duplicates'] = [];
  for (const event of events) {
    const kept = first.get(event.eventId);
    if (kept) {
      duplicates.push({ event, identical: JSON.stringify(kept) === JSON.stringify(event) });
    } else {
      first.set(event.eventId, event);
      unique.push(event);
    }
  }
  return { unique, duplicates };
}

/**
 * File order is arrival order. The data has no arrival time, so an event's
 * arrival is the latest occurred_at seen so far (SPEC D9).
 */
export function withArrival(events: OrderEvent[]): ArrivedEvent[] {
  let clock = -Infinity;
  return events.map((event) => {
    const late = event.occurredAt < clock;
    clock = Math.max(clock, event.occurredAt);
    return { event, arrivedAt: clock, late };
  });
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
