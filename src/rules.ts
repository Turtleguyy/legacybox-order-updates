// The rules: what each event means for an order, and what the family hears
// about it, and when. Everything a product decision can change lives here.
// See SPEC.md for the reasoning behind each entry.

import type { EmailKind, ImmediateMessage } from './messages.ts';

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

export type TrackRule =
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

// ---------------------------------------------------------------------------
// What the family hears (SPEC rules table)
// ---------------------------------------------------------------------------

/** Feature flags, split by risk (BRIEF "Rollout"). Each can be turned off alone. */
export interface Flags {
  /** Box received, memories ready, originals shipped back. */
  immediate: boolean;
  /** The needs-attention email, and the "couldn't recover" part of the ready email. */
  needsAttention: boolean;
  /** The daily digest. */
  digest: boolean;
}

export const FLAGS: Flags = { immediate: true, needsAttention: true, digest: true };

export type ImmediateEmail = 'received' | 'shipped' | 'ready' | 'attention' | 'resolved';

/**
 * Emails a customer can't turn off (SPEC D14): something irreplaceable may be
 * at risk, and we need them to reply or call. If we send that, we also send
 * the news that it's fixed.
 */
export const ALWAYS_SENT = ['attention', 'resolved'] as const satisfies readonly EmailKind[];

/** Emails a customer can choose to get or not. */
export type OptionalEmail = Exclude<EmailKind, (typeof ALWAYS_SENT)[number]>;

export type CustomerEmails = Record<string, readonly OptionalEmail[]>;

/**
 * Customers who chose which emails they get (SPEC D14). Each one gets only the
 * emails listed, plus ALWAYS_SENT. A customer who isn't here gets everything.
 * This is the customer's choice, separate from FLAGS: an email needs both.
 */
export const CUSTOMER_EMAILS: CustomerEmails = {
  cus_77: ['ready'], // only wants to hear when their memories are ready
};

export type SendRule =
  /** Its own email right away (once per dedupe key). Bad news may wait overnight. */
  | { send: 'immediate'; email: ImmediateEmail; flag: keyof Flags }
  /** Folded into the next 6pm digest. */
  | { send: 'digest' }
  /** Never shown to the family. */
  | { send: 'never'; why: string };

export type EventRule = TrackRule & SendRule;

/**
 * An item we gave the family bad news about is now digitized, and no digest
 * will tell them (SPEC D15). No event maps to this: the engine sends it.
 */
export const RESOLVED_EMAIL = { email: 'resolved', flag: 'needsAttention' } as const satisfies {
  email: ImmediateEmail;
  flag: keyof Flags;
};

export const EVENT_RULES = {
  box_received: { track: 'shared', send: 'immediate', email: 'received', flag: 'immediate' },
  items_counted: { track: 'physical', step: 'counted', staleFrom: 'shipped_back', send: 'digest' },
  box_shipped_back: { track: 'physical', step: 'shipped_back', send: 'immediate', email: 'shipped', flag: 'immediate' },
  item_digitized: { track: 'digital', step: 'digitizing', staleFrom: 'ready', send: 'digest' },
  order_quality_checked: { track: 'digital', step: 'quality_checked', send: 'never', why: 'internal' },
  order_ready: { track: 'digital', step: 'ready', send: 'immediate', email: 'ready', flag: 'immediate' },
  item_needs_attention: { track: 'item', send: 'immediate', email: 'attention', flag: 'needsAttention' },
} as const satisfies Record<string, EventRule>;

/**
 * Which emails carry bad news, judged on the message about to go out. Bad
 * news that would arrive overnight waits (SPEC D3), wherever it appears.
 */
export const CARRIES_BAD_NEWS: Record<ImmediateEmail, (m: ImmediateMessage) => boolean> = {
  attention: () => true,
  ready: (m) => m.email === 'ready' && m.unrecovered.length > 0,
  received: () => false,
  resolved: () => false,
  shipped: () => false,
};

/**
 * When held emails are released at the same moment, lower goes first. The
 * ready email goes before alerts, so an alert for an item it already names
 * is dropped instead of repeating the bad news (SPEC D4).
 */
export const RELEASE_ORDER: Record<ImmediateEmail | 'digest', number> = {
  ready: 0,
  attention: 1,
  resolved: 2, // never held
  received: 2,
  shipped: 2,
  digest: 3, // last, so it reflects anything released at the same moment
};

/**
 * Bad news that arrives overnight, customer-local, waits until `endHour`
 * (SPEC D3). On arrival at or after startHour, or before endHour, it's held.
 * At release it's checked again (SPEC D4).
 */
export const OVERNIGHT = { startHour: 21, endHour: 8 };

/** What the family is told about each needs-attention reason. Warm, no fault. */
export const ATTENTION_REASONS: Record<string, string> = {
  tape_broken_repairing:
    "The tape inside has snapped. Our team is repairing it by hand, and we'll keep going as soon as it's mended.",
  cannot_play_mold:
    "We found mold on the tape, so we can't play it safely right now. Playing it could damage it further, so we've paused while we work out the safest next step.",
};
export const ATTENTION_REASON_FALLBACK =
  'It needs a closer look from our team before we can carry on.';

/** The ask in every email about an item in trouble (BRIEF "What support needs"). */
export const HELP_ASK = 'Reply or call us so we can help.';

/** How unlabeled items are named: [one, many] (SPEC D8). */
export const FORMAT_NOUNS: Record<string, [string, string]> = {
  VHS: ['VHS tape', 'VHS tapes'],
  MiniDV: ['MiniDV tape', 'MiniDV tapes'],
  '8mm film': ['reel of 8mm film', 'reels of 8mm film'],
  photos: ['photo batch', 'photo batches'],
};
export const FORMAT_NOUN_FALLBACK: [string, string] = ['item', 'items'];

// ---------------------------------------------------------------------------
// Daily digest (SPEC D5-D7)
// ---------------------------------------------------------------------------

/**
 * One digest per order per day, at the facility's end of day, covering news
 * that arrived since the previous cutoff. Only sent if there's fresh news.
 */
export const DIGEST = { hour: 18, timeZone: FACILITY_TIME_ZONE };

/** The steps the digest shows, in order. Quality checked is internal, so it isn't here. */
export const TRACKER_STEPS = [
  { label: 'Box received', track: 'shared' },
  { label: 'Items counted', track: 'physical', step: 'counted' },
  /** `ongoing`: shown as in progress while the track is on this step. */
  { label: 'Digitizing', track: 'digital', step: 'digitizing', ongoing: true },
  { label: 'Memories ready', track: 'digital', step: 'ready' },
  { label: 'Originals shipped back', track: 'physical', step: 'shipped_back' },
] as const satisfies readonly (
  | { label: string; track: 'shared' }
  | { label: string; track: 'physical'; step: PhysicalStep }
  | { label: string; track: 'digital'; step: DigitalStep; ongoing?: boolean }
)[];

export type EventType = keyof typeof EVENT_RULES;
export const EVENT_TYPES = Object.keys(EVENT_RULES) as EventType[];
