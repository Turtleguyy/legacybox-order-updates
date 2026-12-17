// The rules: what each event means for an order, and (from slice 2) what the
// family hears about it. Everything a product decision can change lives here.
// See SPEC.md for the reasoning behind each entry.

// ---------------------------------------------------------------------------
// Tracks (SPEC D1, D2)
//
// "Received" comes before everything. After it, the box (physical) and the
// memories (digital) move independently. Steps only move forward.
// ---------------------------------------------------------------------------

export const PHYSICAL_STEPS = ['none', 'counted', 'shipped_back'] as const;
export const DIGITAL_STEPS = ['none', 'digitizing', 'quality_checked', 'ready'] as const;

export type PhysicalStep = (typeof PHYSICAL_STEPS)[number];
export type DigitalStep = (typeof DIGITAL_STEPS)[number];

export type EventRule =
  /** "Received": step 0 of both tracks. Stale once either track has moved past it. */
  | { track: 'shared' }
  /** A step on the physical track. Stale once the track has reached `staleFrom`. */
  | { track: 'physical'; step: PhysicalStep; staleFrom?: PhysicalStep }
  /** A step on the digital track. Stale once the track has reached `staleFrom`. */
  | { track: 'digital'; step: DigitalStep; staleFrom?: DigitalStep }
  /** About one item, not the order. No track step. */
  | { track: 'item' };

// On top of the track checks: any event about an item (item_digitized,
// item_needs_attention) is stale once that item is already digitized.

export const EVENT_RULES = {
  box_received: { track: 'shared' },
  items_counted: { track: 'physical', step: 'counted', staleFrom: 'shipped_back' },
  box_shipped_back: { track: 'physical', step: 'shipped_back' },
  item_digitized: { track: 'digital', step: 'digitizing', staleFrom: 'ready' },
  order_quality_checked: { track: 'digital', step: 'quality_checked' },
  order_ready: { track: 'digital', step: 'ready' },
  item_needs_attention: { track: 'item' },
} as const satisfies Record<string, EventRule>;

export type EventType = keyof typeof EVENT_RULES;
export const EVENT_TYPES = Object.keys(EVENT_RULES) as EventType[];

// ---------------------------------------------------------------------------
// Time zones (SPEC D10)
// ---------------------------------------------------------------------------

/** The facility's zone: digests go out at its end of day. */
export const FACILITY_TIME_ZONE = 'America/Chicago';

/**
 * ASSUMPTION: the data carries no customer time zone. These were assigned by
 * hand for the work sample. A real build needs a source for this.
 */
export const CUSTOMER_TIME_ZONES: Record<string, string> = {
  cus_77: 'America/New_York',
  cus_88: 'America/Los_Angeles',
};

/** Used when a customer has no known zone. Marked as a fallback so support can see it. */
export const FALLBACK_TIME_ZONE = FACILITY_TIME_ZONE;
