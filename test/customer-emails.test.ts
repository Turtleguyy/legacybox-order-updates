import { describe, expect, it } from 'vitest';
import { run as runWithRules, type RunOptions } from '../src/engine.ts';
import type { OrderEvent } from '../src/events.ts';
import { renderEmail } from '../src/render/index.ts';
import type { OptionalEmail } from '../src/rules.ts';
import { ev, realEvents, run } from './helpers.ts';

type Result = ReturnType<typeof run>;
const sends = (r: Result, order?: string) =>
  r.sent.filter((d) => !order || d.orderId === order).map((d) => `${d.at} ${d.orderId} ${d.email}`);
const ALL: OptionalEmail[] = ['received', 'ready', 'shipped', 'digest'];

describe('customer choices on events.json (SPEC D14)', () => {
  const before = run(realEvents());
  const after = runWithRules(realEvents()); // the real CUSTOMER_EMAILS: cus_77 is ready only

  it('cus_77 gets only ready emails, needs-attention alerts, and the news that an item is fixed', () => {
    expect(sends(after, 'ord_1042')).toEqual([
      '2026-12-03T13:00:00.000Z ord_1042 attention',
      '2026-12-03T20:05:31.000Z ord_1042 resolved',
      '2026-12-04T14:30:00.000Z ord_1042 ready',
    ]);
    expect(sends(after, 'ord_1043')).toEqual(['2026-12-05T13:00:00.000Z ord_1043 attention']);
  });

  it("cus_88's order behaves exactly as before: same decisions, same emails", () => {
    const ofOrder = (r: Result) => r.decisions.filter((d) => d.orderId === 'ord_2001');
    expect(sends(after, 'ord_2001')).toHaveLength(5);
    expect(ofOrder(after)).toEqual(ofOrder(before));
  });

  it('logs each email the customer turned off as customer_off', () => {
    const off = after.decisions.filter((d) => d.reason === 'customer_off');
    expect(off).toHaveLength(9);
    expect(off.every((d) => d.outcome === 'dropped' && d.customerId === 'cus_77')).toBe(true);
  });

  it('still tracks the progress of their orders', () => {
    expect(after.orders).toEqual(before.orders);
  });

  it.each(ALL)('turning off %s drops only that email', (email) => {
    const r = run(realEvents(), { customerEmails: { cus_77: ALL.filter((e) => e !== email) } });
    const expected = before.sent.filter((d) => d.customerId !== 'cus_77' || d.email !== email);
    const others = r.sent.filter((d) => d.email !== 'resolved');
    expect(others.map((d) => d.key)).toEqual(expected.map((d) => d.key));
    // Without the digest, the good news about Wedding needs its own email.
    expect(r.sent.length - others.length).toBe(email === 'digest' ? 1 : 0);
  });

  it('an empty list leaves only needs-attention alerts and their good news', () => {
    const r = run(realEvents(), { customerEmails: { cus_77: [] } });
    expect(r.sent.filter((d) => d.customerId === 'cus_77').map((d) => d.email)).toEqual(['attention', 'resolved', 'attention']);
  });
});

// cus_77 is in New York (UTC-5 in December).
describe('customer choices (synthetic)', () => {
  const item = { item_id: 'itm_9', format: 'VHS', label: 'Graduation' };
  const counted = ev('items_counted', '2026-12-08T15:00:00Z', { counts: { VHS: 1 } });
  const attention = (at: string) => ev('item_needs_attention', at, { ...item, reason: 'cannot_play_mold' });
  const only = (events: OrderEvent[], emails: OptionalEmail[], options: RunOptions = {}) =>
    run(events, { ...options, customerEmails: { cus_77: emails } });
  const htmlOf = (r: Result, email: string) => renderEmail(r.sent.find((d) => d.email === email)!.message!).html;

  it('the needsAttention flag still stops alerts for everyone', () => {
    const r = only([attention('2026-12-08T16:00:00Z')], ['ready'], { flags: { needsAttention: false } });
    expect(r.decisions.map((d) => d.reason)).toEqual(['flag_off']);
  });

  it('ready only: the ready email still names what we could not recover, and still waits until 8am', () => {
    const r = only([counted, attention('2026-12-08T16:00:00Z'), ev('order_ready', '2026-12-09T07:00:00Z')], ['ready']);
    expect(sends(r)).toEqual(['2026-12-08T16:00:00.000Z ord_test attention', '2026-12-09T13:00:00.000Z ord_test ready']);
    expect(htmlOf(r, 'ready')).toContain('Graduation');
  });

  it('ready off: an overnight alert is still sent at 8am, since no ready email covers it', () => {
    const r = only([counted, attention('2026-12-09T04:00:00Z'), ev('order_ready', '2026-12-09T07:00:00Z')], []);
    expect(sends(r)).toEqual(['2026-12-09T13:00:00.000Z ord_test attention']);
  });

  it('the received email promises evening updates only if they get the digest', () => {
    const events = [ev('box_received', '2026-12-08T15:00:00Z')];
    expect(htmlOf(only(events, ALL), 'received')).toContain('each evening');
    expect(htmlOf(only(events, ['received']), 'received')).not.toContain('each evening');
  });

  it('the digest promises a ready email only if they get it', () => {
    const events = [counted, ev('item_digitized', '2026-12-08T16:00:00Z', item)];
    expect(htmlOf(only(events, ALL), 'digest')).toContain("email you as soon as");
    expect(htmlOf(only(events, ['digest']), 'digest')).not.toContain("email you as soon as");
  });
});
