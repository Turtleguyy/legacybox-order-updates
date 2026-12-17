// Order state: the facts we know about each order, built from events in
// arrival order. Tracks only move forward (SPEC D1, D2).

import { dedupe, withArrival, type ArrivedEvent, type OrderEvent } from './events.ts';
import {
  DIGITAL_STEPS,
  EVENT_RULES,
  PHYSICAL_STEPS,
  TRACKER_STEPS,
  type DigitalStep,
  type EventRule,
  type PhysicalStep,
} from './rules.ts';

export interface ItemState {
  itemId: string;
  format: string;
  label: string;
  status: 'digitized' | 'needs_attention';
  /** The latest needs-attention reason, kept after the item is digitized. */
  attentionReason?: string;
}

export interface OrderState {
  orderId: string;
  customerId: string;
  /** Shared step 0: true once any event has arrived for the order. */
  received: boolean;
  physical: PhysicalStep;
  digital: DigitalStep;
  /** Items per format, from the latest items_counted. */
  expected: Record<string, number>;
  items: Map<string, ItemState>;
}

export function newOrder(orderId: string, customerId: string): OrderState {
  return {
    orderId,
    customerId,
    received: false,
    physical: 'none',
    digital: 'none',
    expected: {},
    items: new Map(),
  };
}

/**
 * Whether the event is behind where the order already is (SPEC D2). Check
 * this before `applyEvent`: a stale event still updates facts, but nothing
 * should be sent for it.
 */
export function isStale(order: OrderState, event: OrderEvent): boolean {
  // Any event about an item is stale once that item is digitized: a re-scan
  // or a late alert must not tell the family about it again.
  if ('item' in event && order.items.get(event.item.itemId)?.status === 'digitized') return true;
  return isBehindTrack(order, event.type);
}

/**
 * The track part of the stale check alone. The digest uses it at 6pm to
 * re-check news that was fresh when it arrived (SPEC D6).
 */
export function isBehindTrack(order: OrderState, type: OrderEvent['type']): boolean {
  const rule: EventRule = EVENT_RULES[type];
  switch (rule.track) {
    case 'shared':
      return order.physical !== 'none' || order.digital !== 'none';
    case 'physical':
      return rule.staleFrom !== undefined && atOrPast(PHYSICAL_STEPS, order.physical, rule.staleFrom);
    case 'digital':
      return rule.staleFrom !== undefined && atOrPast(DIGITAL_STEPS, order.digital, rule.staleFrom);
    case 'item':
      return false;
  }
}

export type TrackerStatus = 'done' | 'in_progress' | 'upcoming';

/** The digest's step tracker (SPEC "Tracker display"). */
export function tracker(order: OrderState): { label: string; status: TrackerStatus }[] {
  return TRACKER_STEPS.map((s): { label: string; status: TrackerStatus } => {
    if (s.track === 'shared') return { label: s.label, status: order.received ? 'done' : 'upcoming' };
    const [steps, current] =
      s.track === 'physical' ? [PHYSICAL_STEPS as readonly string[], order.physical] : [DIGITAL_STEPS as readonly string[], order.digital];
    const reached = steps.indexOf(current) >= steps.indexOf(s.step);
    if (!reached) return { label: s.label, status: 'upcoming' };
    return { label: s.label, status: 'ongoing' in s && s.ongoing && current === s.step ? 'in_progress' : 'done' };
  });
}

/** Applies an event's facts to the order. */
export function applyEvent(order: OrderState, event: OrderEvent): void {
  if (event.orderId !== order.orderId || event.customerId !== order.customerId) {
    throw new Error(
      `${event.eventId}: belongs to ${event.orderId}/${event.customerId}, not ${order.orderId}/${order.customerId}`,
    );
  }
  order.received = true;

  const rule: EventRule = EVENT_RULES[event.type];
  if (rule.track === 'physical') order.physical = furthest(PHYSICAL_STEPS, order.physical, rule.step);
  if (rule.track === 'digital') order.digital = furthest(DIGITAL_STEPS, order.digital, rule.step);

  switch (event.type) {
    case 'items_counted':
      order.expected = { ...event.counts };
      break;
    case 'item_digitized': {
      const prev = order.items.get(event.item.itemId);
      order.items.set(event.item.itemId, {
        ...event.item,
        label: event.item.label || prev?.label || '',
        status: 'digitized',
        ...(prev?.attentionReason ? { attentionReason: prev.attentionReason } : {}),
      });
      break;
    }
    case 'item_needs_attention': {
      const prev = order.items.get(event.item.itemId);
      if (prev?.status === 'digitized') break; // A late alert can't undo a digitized item.
      order.items.set(event.item.itemId, {
        ...event.item,
        label: event.item.label || prev?.label || '',
        status: 'needs_attention',
        attentionReason: event.reason,
      });
      break;
    }
  }
}

export interface Replayed {
  orders: Map<string, OrderState>;
  /** Each unique event in arrival order, with whether it was stale on arrival. */
  timeline: (ArrivedEvent & { stale: boolean })[];
  duplicates: ReturnType<typeof dedupe>['duplicates'];
}

/** Builds every order's state from raw events in file order. */
export function replayState(events: OrderEvent[]): Replayed {
  const { unique, duplicates } = dedupe(events);
  const orders = new Map<string, OrderState>();
  const timeline: Replayed['timeline'] = [];
  for (const arrived of withArrival(unique)) {
    const { event } = arrived;
    let order = orders.get(event.orderId);
    if (!order) {
      order = newOrder(event.orderId, event.customerId);
      orders.set(event.orderId, order);
    }
    const stale = isStale(order, event);
    applyEvent(order, event);
    timeline.push({ ...arrived, stale });
  }
  return { orders, timeline, duplicates };
}

/** Number of counted items and how many are digitized. */
export function progress(order: OrderState): { done: number; total: number } {
  const total = Object.values(order.expected).reduce((a, b) => a + b, 0);
  let done = 0;
  for (const item of order.items.values()) if (item.status === 'digitized') done++;
  return { done, total };
}

function atOrPast<S extends string>(steps: readonly S[], current: S, target: S): boolean {
  return steps.indexOf(current) >= steps.indexOf(target);
}

function furthest<S extends string>(steps: readonly S[], current: S, next: S): S {
  return steps.indexOf(next) > steps.indexOf(current) ? next : current;
}
