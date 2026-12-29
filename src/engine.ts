// Replays events in arrival order and decides what each family hears, and
// when. The rules themselves are data in rules.ts. This file only applies them.

import type { OrderEvent } from './events.ts';
import type { DigestMessage, EmailKind, ImmediateMessage, ItemRef, Message } from './messages.ts';
import {
  ALWAYS_SENT,
  CARRIES_BAD_NEWS,
  CUSTOMER_EMAILS,
  DIGEST,
  EVENT_RULES,
  FLAGS,
  OVERNIGHT,
  RELEASE_ORDER,
  RESOLVED_EMAIL,
  type CustomerEmails,
  type EventRule,
  type Flags,
  type ImmediateEmail,
} from './rules.ts';
import { applyEvent, isBehindTrack, isStale, newOrder, progress, tracker, type OrderState } from './state.ts';
import { customerTimeZone, localDate, nextLocalTime, wallTime } from './time.ts';

export type DropReason =
  | 'duplicate' // same event_id seen before
  | 'invalid' // inconsistent with earlier events (see `detail`); skipped, the run carries on
  | 'stale' // behind where the order already is (SPEC D2); for a digest, all its news went stale (D6)
  | 'internal' // never shown to families (quality checked)
  | 'flag_off' // its feature flag is off (SPEC D11)
  | 'customer_off' // the customer chose not to get this email (SPEC D14)
  | 'already_sent' // that update already went out
  | 'resolved' // held alert: the item was digitized before 8am (SPEC D4)
  | 'covered_by_ready'; // held alert: the ready email already named the item (SPEC D4); good news: a held ready email will cover it (D15)

/** One line of the sent log (SPEC D12). */
export interface Decision {
  /** When the decision was made, ISO 8601 UTC. For a send, when it goes out. */
  at: string;
  outcome: 'sent' | 'held' | 'dropped';
  reason?: DropReason | 'overnight';
  orderId: string;
  customerId: string;
  /** The event behind the decision. */
  eventId?: string;
  email?: EmailKind;
  /** Never the same key twice among sends. */
  key?: string;
  /** For held alerts: when they'll be checked again. */
  releaseAt?: string;
  /** Why an event was invalid. */
  detail?: string;
  /** The customer had no known time zone; the fallback was used (SPEC D10). */
  timeZoneFallback?: true;
  /** What was sent, captured at send time. */
  message?: Message;
}

export interface RunOptions {
  flags?: Partial<Flags>;
  /** Which emails each customer chose. Defaults to CUSTOMER_EMAILS in rules.ts. */
  customerEmails?: CustomerEmails;
  /**
   * Fire timers due up to this time after the last event (SPEC D9). Defaults
   * to the first 6pm Central cutoff at or after the last arrival.
   */
  until?: string | number;
}

export interface RunResult {
  decisions: Decision[];
  sent: Decision[];
  orders: Map<string, OrderState>;
}

type ImmediateRule = Extract<EventRule, { send: 'immediate' }>;

type Timer = { at: number; seq: number } & (
  /** A held update, checked again and sent (or dropped) when it fires. */
  | { kind: 'release'; event: OrderEvent; rule: ImmediateRule }
  /** An order's 6pm digest cutoff. */
  | { kind: 'digest'; orderId: string }
);

/** What has been said to each order's family so far. */
interface Notified {
  sentKeys: Set<string>;
  /** Items the ready email named as couldn't be recovered. */
  namedInReady: Set<string>;
  /** Items whose needs-attention email went out. */
  attentionSent: Set<string>;
  /** Digest news that arrived since the last cutoff, and whether a cutoff is scheduled. */
  digestNews: OrderEvent[];
  digestScheduled: boolean;
}

export function run(events: OrderEvent[], options: RunOptions = {}): RunResult {
  return new Engine(options).run(events);
}

class Engine {
  private readonly flags: Flags;
  private readonly customerEmails: CustomerEmails;
  private readonly until: number | undefined;
  private clock = -Infinity;
  private seq = 0;
  private readonly seenIds = new Set<string>();
  private readonly orders = new Map<string, OrderState>();
  private readonly notified = new Map<string, Notified>();
  private timers: Timer[] = [];
  private readonly decisions: Decision[] = [];

  constructor(options: RunOptions) {
    this.flags = { ...FLAGS, ...options.flags };
    this.customerEmails = options.customerEmails ?? CUSTOMER_EMAILS;
    this.until = options.until === undefined ? undefined : toMs(options.until);
  }

  run(events: OrderEvent[]): RunResult {
    for (const event of events) this.receive(event);
    if (this.clock > -Infinity) {
      this.fireTimers(this.until ?? nextLocalTime(this.clock, DIGEST.timeZone, DIGEST.hour), true);
    }
    return {
      decisions: this.decisions,
      sent: this.decisions.filter((d) => d.outcome === 'sent'),
      orders: this.orders,
    };
  }

  /** The replay loop, one event at a time (SPEC "Order state model"). */
  private receive(event: OrderEvent): void {
    if (this.seenIds.has(event.eventId)) {
      this.log(event, { outcome: 'dropped', reason: 'duplicate', eventId: event.eventId });
      return;
    }
    this.seenIds.add(event.eventId);
    // One bad event must not stop every other family's emails.
    const known = this.orders.get(event.orderId);
    if (known && known.customerId !== event.customerId) {
      const detail = `order ${event.orderId} belongs to ${known.customerId}, not ${event.customerId}`;
      this.log(event, { outcome: 'dropped', reason: 'invalid', eventId: event.eventId, detail });
      return;
    }
    const order = this.order(event);
    this.clock = Math.max(this.clock, event.occurredAt);
    this.fireTimers(this.clock, false);

    const stale = isStale(order, event);
    const wasStuck = 'item' in event && order.items.get(event.item.itemId)?.status === 'needs_attention';
    applyEvent(order, event);
    if (wasStuck) this.sendResolved(order, event, stale);

    const rule: EventRule = EVENT_RULES[event.type];
    switch (rule.send) {
      case 'never':
        this.log(order, { outcome: 'dropped', reason: 'internal', eventId: event.eventId });
        return;
      case 'digest': {
        if (stale) return;
        const n = this.notifiedFor(order);
        n.digestNews.push(event);
        if (!n.digestScheduled) {
          // The window is (previous cutoff, this cutoff]: an event at exactly 6pm makes that day's digest.
          const at = nextLocalTime(this.clock, DIGEST.timeZone, DIGEST.hour);
          this.timers.push({ at, seq: this.seq++, kind: 'digest', orderId: order.orderId });
          n.digestScheduled = true;
        }
        return;
      }
      case 'immediate': {
        const base = { eventId: event.eventId, email: rule.email };
        if (stale) return this.log(order, { ...base, outcome: 'dropped', reason: 'stale' });
        const off = this.turnedOff(order, rule.email, rule.flag);
        if (off) return this.log(order, { ...base, outcome: 'dropped', reason: off });
        const { timeZone } = customerTimeZone(order.customerId);
        if (CARRIES_BAD_NEWS[rule.email](this.compose(order, event, rule.email)) && isOvernight(this.clock, timeZone)) {
          const releaseAt = nextLocalTime(this.clock, timeZone, OVERNIGHT.endHour);
          this.timers.push({ at: releaseAt, seq: this.seq++, kind: 'release', event, rule });
          return this.log(order, { ...base, outcome: 'held', reason: 'overnight', releaseAt: iso(releaseAt) });
        }
        return this.deliver(order, event, rule, this.clock);
      }
    }
  }

  /** Last checks, then send (SPEC D4: the same checks run at release). */
  private deliver(order: OrderState, event: OrderEvent, rule: ImmediateRule, at: number): void {
    const n = this.notifiedFor(order);
    const { email } = rule;
    const key = dedupeKey(email, event);
    const base = { eventId: event.eventId, email, key };
    const drop = (reason: DropReason) => this.log(order, { ...base, outcome: 'dropped', reason }, at);

    const off = this.turnedOff(order, email, rule.flag);
    if (off) return drop(off);
    if ('item' in event) {
      if (order.items.get(event.item.itemId)?.status === 'digitized') return drop('resolved');
      if (n.namedInReady.has(event.item.itemId)) return drop('covered_by_ready');
    }
    if (n.sentKeys.has(key)) return drop('already_sent');

    const message = this.compose(order, event, email);
    n.sentKeys.add(key);
    if (message.email === 'attention') n.attentionSent.add(message.item.itemId);
    if (message.email === 'ready') for (const i of message.unrecovered) n.namedInReady.add(i.itemId);
    this.log(order, { ...base, outcome: 'sent', message }, at);
  }

  /**
   * Good news about an item the family has had bad news about, when no digest
   * will carry it: they turned the digest off, or the order is already ready
   * (SPEC D15). Good news isn't held overnight.
   */
  private sendResolved(order: OrderState, event: OrderEvent, stale: boolean): void {
    if (event.type !== 'item_digitized' || !this.heardBadNews(order, event.item.itemId)) return;
    if (!stale && this.chose(order, 'digest')) return; // left to the digest; sendDigest checks it got through

    const { email, flag } = RESOLVED_EMAIL;
    const base = { eventId: event.eventId, email, key: dedupeKey(email, event) };
    const off = this.turnedOff(order, email, flag);
    if (off) return this.log(order, { ...base, outcome: 'dropped', reason: off });
    const readyHeld = this.timers.some(
      (t) => t.kind === 'release' && t.rule.email === 'ready' && t.event.orderId === order.orderId,
    );
    if (readyHeld) return this.log(order, { ...base, outcome: 'dropped', reason: 'covered_by_ready' });
    this.notifiedFor(order).sentKeys.add(base.key);
    this.log(order, { ...base, outcome: 'sent', message: this.compose(order, event, email) });
  }

  /**
   * Good news that was left to a digest but isn't in it, because the digest
   * was dropped or the news went stale. The ready email covers it, unless
   * that's off for this customer too (SPEC D15).
   */
  private sendMissedGoodNews(order: OrderState, missed: OrderEvent[], at: number): void {
    if (!this.turnedOff(order, 'ready', EVENT_RULES.order_ready.flag)) return;
    const { email, flag } = RESOLVED_EMAIL;
    if (this.turnedOff(order, email, flag)) return;
    const { sentKeys } = this.notifiedFor(order);
    for (const event of missed) {
      if (event.type !== 'item_digitized' || !this.heardBadNews(order, event.item.itemId)) continue;
      const key = dedupeKey(email, event);
      if (sentKeys.has(key)) continue; // they turned the digest off, and heard on arrival
      sentKeys.add(key);
      this.log(order, { eventId: event.eventId, email, key, outcome: 'sent', message: this.compose(order, event, email) }, at);
    }
  }

  /** Whether an alert or the ready email told the family this item was in trouble. */
  private heardBadNews(order: OrderState, itemId: string): boolean {
    const n = this.notifiedFor(order);
    return n.attentionSent.has(itemId) || n.namedInReady.has(itemId);
  }

  /** Why this email is off for this customer, if it is: our flag first, then their choice (SPEC D11, D14). */
  private turnedOff(order: OrderState, email: EmailKind, flag: keyof Flags): DropReason | undefined {
    if (!this.flags[flag]) return 'flag_off';
    return this.chose(order, email) ? undefined : 'customer_off';
  }

  /** Whether the customer's own choices allow this email (SPEC D14). */
  private chose(order: OrderState, email: EmailKind): boolean {
    const chosen: readonly EmailKind[] | undefined = this.customerEmails[order.customerId];
    return !chosen || chosen.includes(email) || (ALWAYS_SENT as readonly EmailKind[]).includes(email);
  }

  /** The 6pm cutoff for one order (SPEC D5, D6, D7). */
  private sendDigest(order: OrderState, at: number): void {
    const n = this.notifiedFor(order);
    const news = n.digestNews;
    n.digestNews = [];
    n.digestScheduled = false;

    const date = localDate(at, DIGEST.timeZone);
    const key = `digest:${order.orderId}:${date}`;
    const base = { email: 'digest' as const, key };
    const drop = (reason: DropReason) => {
      this.log(order, { ...base, outcome: 'dropped', reason }, at);
      this.sendMissedGoodNews(order, news, at);
    };

    // News fresh on arrival can go stale by 6pm: digitizing after ready.
    const fresh = news.filter((e) => !isBehindTrack(order, e.type));
    if (fresh.length === 0) return drop('stale');
    const off = this.turnedOff(order, 'digest', 'digest');
    if (off) return drop(off);
    if (n.sentKeys.has(key)) return drop('already_sent');

    const ref = (itemId: string): ItemRef => {
      const { format, label } = order.items.get(itemId)!;
      return { itemId, format, label };
    };
    const digitized = fresh.flatMap((e) => ('item' in e ? [ref(e.item.itemId)] : []));
    const counted = fresh.some((e) => 'counts' in e);
    const message: DigestMessage = {
      orderId: order.orderId,
      customerId: order.customerId,
      email: 'digest',
      date,
      progress: progress(order),
      ...(counted ? { counted: { ...order.expected } } : {}),
      digitized,
      goodNews: digitized.filter((i) => n.attentionSent.has(i.itemId)),
      // Attention content: hidden with its flag, like the ready email's list (SPEC D11).
      lookingAfter: this.flags.needsAttention
        ? [...order.items.values()].filter((i) => i.status === 'needs_attention' && n.attentionSent.has(i.itemId)).length
        : 0,
      readyEmail: !this.turnedOff(order, 'ready', EVENT_RULES.order_ready.flag),
      tracker: tracker(order),
    };
    n.sentKeys.add(key);
    this.log(order, { ...base, outcome: 'sent', message }, at);
    this.sendMissedGoodNews(order, news.filter((e) => !fresh.includes(e)), at);
  }

  /** Builds the message from the order as it is at send time. */
  private compose(order: OrderState, event: OrderEvent, email: ImmediateEmail): ImmediateMessage {
    const ids = { orderId: order.orderId, customerId: order.customerId };
    switch (email) {
      case 'received':
        return { ...ids, email, eveningUpdates: !this.turnedOff(order, 'digest', 'digest') };
      case 'shipped':
        return { ...ids, email };
      case 'ready': {
        const stuck: ItemRef[] = [...order.items.values()]
          .filter((i) => i.status === 'needs_attention')
          .map(({ itemId, format, label }) => ({ itemId, format, label }));
        // SPEC D13, D11: naming them is attention content; the partial lead line is not.
        // A customer's choices never hide it (SPEC D14).
        return { ...ids, email, partial: stuck.length > 0, unrecovered: this.flags.needsAttention ? stuck : [] };
      }
      case 'attention': {
        if (event.type !== 'item_needs_attention') throw new Error(`attention email from ${event.type}`);
        const item = order.items.get(event.item.itemId);
        return {
          ...ids,
          email,
          item: { itemId: event.item.itemId, format: event.item.format, label: item?.label || event.item.label },
          // A later alert for the same item may have changed the reason while this one was held.
          reason: item?.attentionReason ?? event.reason,
        };
      }
      case 'resolved': {
        if (event.type !== 'item_digitized') throw new Error(`resolved email from ${event.type}`);
        const { itemId, format, label } = order.items.get(event.item.itemId)!;
        const afterReady = this.notifiedFor(order).namedInReady.has(itemId);
        return { ...ids, email, item: { itemId, format, label }, afterReady };
      }
    }
  }

  /**
   * Fires timers due before `upTo` (or at it, when `inclusive`), in time
   * order. During replay a timer fires once the clock moves past it; at the
   * end of input it fires up to and including `until` (SPEC D9).
   */
  private fireTimers(upTo: number, inclusive: boolean): void {
    for (;;) {
      const rank = (t: Timer) => RELEASE_ORDER[t.kind === 'digest' ? 'digest' : t.rule.email];
      this.timers.sort((a, b) => a.at - b.at || rank(a) - rank(b) || a.seq - b.seq);
      const next = this.timers[0];
      if (!next || next.at > upTo || (!inclusive && next.at === upTo)) return;
      this.timers.shift();
      if (next.kind === 'digest') this.sendDigest(this.orders.get(next.orderId)!, next.at);
      else this.deliver(this.orders.get(next.event.orderId)!, next.event, next.rule, next.at);
    }
  }

  private order(event: OrderEvent): OrderState {
    let order = this.orders.get(event.orderId);
    if (!order) {
      order = newOrder(event.orderId, event.customerId);
      this.orders.set(event.orderId, order);
    }
    return order;
  }

  private notifiedFor(order: OrderState): Notified {
    let n = this.notified.get(order.orderId);
    if (!n) {
      n = { sentKeys: new Set(), namedInReady: new Set(), attentionSent: new Set(), digestNews: [], digestScheduled: false };
      this.notified.set(order.orderId, n);
    }
    return n;
  }

  private log(
    order: { orderId: string; customerId: string },
    d: Omit<Decision, 'at' | 'orderId' | 'customerId'>,
    at: number = this.clock,
  ): void {
    const fallback = customerTimeZone(order.customerId).fallback;
    this.decisions.push({
      at: iso(at),
      orderId: order.orderId,
      customerId: order.customerId,
      ...d,
      ...(fallback ? { timeZoneFallback: true as const } : {}),
    });
  }
}

/** Overnight in the customer's zone (SPEC D3): [startHour, endHour). */
export function isOvernight(instant: number, timeZone: string): boolean {
  const { hour } = wallTime(instant, timeZone);
  return hour >= OVERNIGHT.startHour || hour < OVERNIGHT.endHour;
}

/** One key per update: order-level emails once per order, item emails once per item. */
export function dedupeKey(email: ImmediateEmail, event: OrderEvent): string {
  return 'item' in event ? `${email}:${event.orderId}:${event.item.itemId}` : `${email}:${event.orderId}`;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function toMs(t: string | number): number {
  const ms = typeof t === 'number' ? t : Date.parse(t);
  if (Number.isNaN(ms)) throw new Error(`not a time: ${t}`);
  return ms;
}
