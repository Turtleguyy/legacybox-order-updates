import { describe, expect, it } from 'vitest';
import { isOvernight, run, type Decision, type RunOptions } from '../src/engine.ts';
import type { OrderEvent } from '../src/events.ts';
import { ev, realEvents } from './helpers.ts';

const brief = (d: Decision, withEvent = true) =>
  [d.at, d.outcome, d.reason, d.orderId, d.email, withEvent && d.eventId].filter(Boolean).join(' ');
// Slice 2 tests look at immediate emails only; digests are covered in digest.test.ts.
const imm = (r: ReturnType<typeof run>) => r.sent.filter((d) => d.email !== 'digest');
const sends = (r: ReturnType<typeof run>) => imm(r).map((d) => `${d.at} ${d.orderId} ${d.email}`);
const byEvent = (r: ReturnType<typeof run>, id: string) => r.decisions.filter((d) => d.eventId === id).map((d) => brief(d));

describe('immediate updates on events.json', () => {
  const r = run(realEvents());

  it('sends exactly the 8 immediate emails in the spec, at the right times', () => {
    expect(sends(r)).toEqual([
      '2026-11-30T16:45:00.000Z ord_2001 received',
      '2026-12-02T15:10:00.000Z ord_2001 ready',
      '2026-12-03T13:00:00.000Z ord_1042 attention',
      '2026-12-03T14:00:12.000Z ord_1043 received',
      '2026-12-03T17:30:00.000Z ord_2001 shipped',
      '2026-12-04T14:30:00.000Z ord_1042 ready',
      '2026-12-05T13:00:00.000Z ord_1043 attention',
      '2026-12-05T16:00:00.000Z ord_1042 shipped',
    ]);
  });

  it('sends one ready email for ord_2001 despite the duplicate evt_0125', () => {
    expect(byEvent(r, 'evt_0125')).toEqual([
      '2026-12-02T15:10:00.000Z sent ord_2001 ready evt_0125',
      '2026-12-02T15:10:00.000Z dropped duplicate ord_2001 evt_0125',
    ]);
  });

  it('logs every duplicate as dropped', () => {
    expect(r.decisions.filter((d) => d.reason === 'duplicate')).toHaveLength(8);
  });

  it("never sends ord_1042's late box_received (stale)", () => {
    expect(byEvent(r, 'evt_0001')).toEqual(['2026-12-04T15:27:00.000Z dropped stale ord_1042 received evt_0001']);
  });

  it('never sends quality checked', () => {
    expect(byEvent(r, 'evt_0124')).toEqual(['2026-12-02T19:04:00.000Z dropped internal ord_2001 evt_0124']);
    expect(byEvent(r, 'evt_0010')).toEqual(['2026-12-04T13:00:00.000Z dropped internal ord_1042 evt_0010']);
  });

  it('holds the Wedding alert (23:12 New York) until 8am, then sends it', () => {
    expect(byEvent(r, 'evt_0005')).toEqual([
      '2026-12-03T04:12:40.000Z held overnight ord_1042 attention evt_0005',
      '2026-12-03T13:00:00.000Z sent ord_1042 attention evt_0005',
    ]);
    expect(r.decisions.find((d) => d.eventId === 'evt_0005' && d.outcome === 'held')!.releaseAt)
      .toBe('2026-12-03T13:00:00.000Z');
  });

  it('holds the moldy tape alert (21:31 New York) until 8am, then sends it', () => {
    expect(byEvent(r, 'evt_0111')).toEqual([
      '2026-12-05T02:31:09.000Z held overnight ord_1043 attention evt_0111',
      '2026-12-05T13:00:00.000Z sent ord_1043 attention evt_0111',
    ]);
  });

  it("ord_1042's ready email names nothing as unrecovered (Wedding was digitized first)", () => {
    const ready = imm(r).find((d) => d.orderId === 'ord_1042' && d.email === 'ready')!;
    expect(ready.message).toMatchObject({ email: 'ready', unrecovered: [] });
  });

  it('never sends the same dedupe key twice', () => {
    const keys = imm(r).map((d) => d.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('uses no time zone fallbacks for the two known customers', () => {
    expect(r.decisions.some((d) => d.timeZoneFallback)).toBe(false);
  });
});

// --- Synthetic orders --------------------------------------------------------
// cus_77 is in New York. In December, New York is UTC-5.

const item = { item_id: 'itm_9', format: 'VHS', label: '' };
const counted = (at: string) => ev('items_counted', at, { counts: { VHS: 2 } });
const attention = (at: string, data: Record<string, unknown> = {}) =>
  ev('item_needs_attention', at, { ...item, reason: 'cannot_play_mold', ...data });
const digitized = (at: string) => ev('item_digitized', at, item);
const ready = (at: string) => ev('order_ready', at);
const tick = (at: string) => ev('box_received', at, {}, { order: 'ord_clock' }); // advances the clock only

const runSyn = (events: OrderEvent[], options?: RunOptions) => run(events, options);
const ofOrder = (r: ReturnType<typeof run>) =>
  r.decisions.filter((d) => d.orderId === 'ord_test' && d.email !== 'digest').map((d) => brief(d, false));

describe('overnight hold and recheck (synthetic)', () => {
  it('drops a held alert when the item is digitized before 8am', () => {
    const r = runSyn([
      counted('2026-12-08T15:00:00Z'),
      attention('2026-12-09T03:00:00Z'), // 22:00 NY
      digitized('2026-12-09T11:00:00Z'), // 06:00 NY
      tick('2026-12-09T14:00:00Z'),
    ]);
    expect(ofOrder(r).filter((l) => l.includes('attention'))).toEqual([
      expect.stringMatching(/^2026-12-09T03:00:00.000Z held overnight/),
      expect.stringMatching(/^2026-12-09T13:00:00.000Z dropped resolved ord_test attention/),
    ]);
  });

  it('holds a ready email that names a lost item overnight; at 8am it goes first and covers the held alert', () => {
    const r = runSyn([
      counted('2026-12-08T15:00:00Z'),
      attention('2026-12-09T04:00:00Z', { label: 'Graduation' }), // 23:00 NY
      ready('2026-12-09T07:00:00Z'), // 02:00 NY
      tick('2026-12-09T14:00:00Z'),
    ]);
    expect(ofOrder(r)).toEqual([
      '2026-12-09T04:00:00.000Z held overnight ord_test attention',
      '2026-12-09T07:00:00.000Z held overnight ord_test ready',
      '2026-12-09T13:00:00.000Z sent ord_test ready',
      '2026-12-09T13:00:00.000Z dropped covered_by_ready ord_test attention',
    ]);
    const readyMsg = imm(r).find((d) => d.email === 'ready')!.message;
    expect(readyMsg).toMatchObject({ partial: true, unrecovered: [{ itemId: 'itm_9', label: 'Graduation' }] });
    const mentions = imm(r).filter((d) => JSON.stringify(d.message).includes('itm_9'));
    expect(mentions).toHaveLength(1);
  });

  it('sends a ready email with no bad news right away, even overnight', () => {
    const r = runSyn([counted('2026-12-08T15:00:00Z'), digitized('2026-12-08T16:00:00Z'), ready('2026-12-09T07:00:00Z')]);
    expect(ofOrder(r)).toEqual(['2026-12-09T07:00:00.000Z sent ord_test ready']);
  });

  it('a held ready email whose item is fixed before 8am goes out with nothing lost', () => {
    const r = runSyn([
      counted('2026-12-08T15:00:00Z'),
      attention('2026-12-08T16:00:00Z'), // 11:00 NY: sent
      ready('2026-12-09T07:00:00Z'), // 02:00 NY: names itm_9, held
      digitized('2026-12-09T10:00:00Z'), // 05:00 NY
      tick('2026-12-09T14:00:00Z'),
    ]);
    const readyDecisions = r.decisions.filter((d) => d.email === 'ready').map((d) => `${d.at} ${d.outcome}`);
    expect(readyDecisions).toEqual(['2026-12-09T07:00:00.000Z held', '2026-12-09T13:00:00.000Z sent']);
    expect(imm(r).find((d) => d.email === 'ready')!.message).toMatchObject({ partial: false, unrecovered: [] });
  });

  it('a held alert goes out with the latest reason for that item', () => {
    const r = runSyn([
      attention('2026-12-09T03:00:00Z', { reason: 'tape_broken_repairing' }), // 22:00 NY
      attention('2026-12-09T04:30:00Z', { reason: 'cannot_play_mold' }), // 23:30 NY
      tick('2026-12-09T14:00:00Z'),
    ]);
    expect(ofOrder(r)).toEqual([
      '2026-12-09T03:00:00.000Z held overnight ord_test attention',
      '2026-12-09T04:30:00.000Z held overnight ord_test attention',
      '2026-12-09T13:00:00.000Z sent ord_test attention',
      '2026-12-09T13:00:00.000Z dropped already_sent ord_test attention',
    ]);
    expect(imm(r)[0]!.message).toMatchObject({ reason: 'cannot_play_mold' });
  });

  it('sends an alert that arrives after the ready email (not named, still true)', () => {
    const r = runSyn([counted('2026-12-08T15:00:00Z'), ready('2026-12-09T15:00:00Z'), attention('2026-12-09T16:00:00Z')]);
    expect(imm(r).map((d) => d.email)).toEqual(['ready', 'attention']);
    expect(imm(r)[0]!.message).toMatchObject({ unrecovered: [] });
  });

  it('names an unresolved item in the ready email without sending a second alert', () => {
    const r = runSyn([
      counted('2026-12-08T15:00:00Z'),
      attention('2026-12-08T16:00:00Z'), // 11:00 NY: sent now
      ready('2026-12-10T15:00:00Z'),
    ]);
    expect(imm(r).map((d) => `${d.at} ${d.email}`)).toEqual([
      '2026-12-08T16:00:00.000Z attention',
      '2026-12-10T15:00:00.000Z ready',
    ]);
    expect(imm(r)[1]!.message).toMatchObject({ unrecovered: [{ itemId: 'itm_9', format: 'VHS', label: '' }] });
  });

  it('a second alert for the same item is not sent again', () => {
    const r = runSyn([attention('2026-12-08T16:00:00Z'), attention('2026-12-08T17:00:00Z')]);
    expect(ofOrder(r)).toEqual([
      expect.stringMatching(/sent ord_test attention/),
      expect.stringMatching(/dropped already_sent ord_test attention/),
    ]);
  });

  it.each([
    ['20:59', '2026-12-09T01:59:00Z', 'sent'],
    ['21:00', '2026-12-09T02:00:00Z', 'held'],
    ['07:59', '2026-12-09T12:59:00Z', 'held'],
    ['08:00', '2026-12-09T13:00:00Z', 'sent'],
  ])('at %s New York the alert is %s', (_local, at, outcome) => {
    const r = runSyn([attention(at)]);
    expect(r.decisions[0]!.outcome).toBe(outcome);
    expect(r.decisions[0]!.at).toBe(new Date(at).toISOString());
  });

  it('isOvernight uses the customer zone: 22:00 New York is 19:00 Los Angeles', () => {
    const t = Date.parse('2026-12-09T03:00:00Z');
    expect(isOvernight(t, 'America/New_York')).toBe(true);
    expect(isOvernight(t, 'America/Los_Angeles')).toBe(false);
  });

  it('holds and releases in Chicago time for a customer with no known zone, and says so', () => {
    const r = runSyn([attention('2026-12-09T04:00:00Z', {})].map((e) => ({ ...e, customerId: 'cus_new' })));
    // 22:00 Chicago → held until 08:00 Chicago (14:00Z), released by the end-of-input flush.
    expect(r.decisions.map((d) => `${d.at} ${d.outcome} ${d.timeZoneFallback}`)).toEqual([
      '2026-12-09T04:00:00.000Z held true',
      '2026-12-09T14:00:00.000Z sent true',
    ]);
  });
});

describe('invalid events', () => {
  it('logs an event whose order changes customer as invalid, and carries on for everyone else', () => {
    const events = realEvents();
    const at = events.findIndex((e) => e.eventId === 'evt_0011'); // ord_1042 order_ready
    const bad = { ...events[at]!, eventId: 'evt_bad', customerId: 'cus_99' };
    const r = run([...events.slice(0, at), bad, ...events.slice(at)]);
    expect(r.decisions.find((d) => d.eventId === 'evt_bad')).toMatchObject({
      outcome: 'dropped',
      reason: 'invalid',
      detail: 'order ord_1042 belongs to cus_77, not cus_99',
    });
    expect(sends(r)).toEqual(sends(run(events)));
  });
});

describe('end of input (synthetic)', () => {
  it('releases a held alert after the last event by default', () => {
    const r = runSyn([attention('2026-12-09T03:00:00Z')]);
    expect(r.decisions.map((d) => `${d.at} ${d.outcome}`)).toEqual([
      '2026-12-09T03:00:00.000Z held',
      '2026-12-09T13:00:00.000Z sent',
    ]);
  });

  it('keeps it held when `until` is before 8am', () => {
    const r = runSyn([attention('2026-12-09T03:00:00Z')], { until: '2026-12-09T12:59:59Z' });
    expect(r.decisions.map((d) => d.outcome)).toEqual(['held']);
  });

  it('sends it when `until` is exactly 8am', () => {
    const r = runSyn([attention('2026-12-09T03:00:00Z')], { until: '2026-12-09T13:00:00Z' });
    expect(r.decisions.map((d) => d.outcome)).toEqual(['held', 'sent']);
  });
});

describe('two tracks (synthetic, SPEC D2)', () => {
  it('sends both shipped back and a later ready', () => {
    const r = runSyn([ev('box_shipped_back', '2026-12-09T15:00:00Z'), ready('2026-12-09T16:00:00Z')]);
    expect(imm(r).map((d) => d.email)).toEqual(['shipped', 'ready']);
  });

  it('drops box received after digitizing has started', () => {
    const r = runSyn([digitized('2026-12-09T15:00:00Z'), ev('box_received', '2026-12-09T14:00:00Z')]);
    expect(ofOrder(r)).toEqual(['2026-12-09T15:00:00.000Z dropped stale ord_test received']);
  });

  it('sends nothing immediate for counted, even after shipped back', () => {
    const r = runSyn([ev('box_shipped_back', '2026-12-09T15:00:00Z'), counted('2026-12-09T16:00:00Z')]);
    expect(imm(r).map((d) => d.email)).toEqual(['shipped']);
  });
});

describe('feature flags (SPEC D11)', () => {
  const full = run(realEvents());
  const sentBy = (r: ReturnType<typeof run>, emails: string[]) =>
    sends(r).filter((s) => emails.some((e) => s.endsWith(` ${e}`)));

  it('immediate off: no received, ready or shipped; alerts unchanged', () => {
    const r = run(realEvents(), { flags: { immediate: false } });
    expect(sentBy(r, ['received', 'ready', 'shipped'])).toEqual([]);
    expect(sentBy(r, ['attention'])).toEqual(sentBy(full, ['attention']));
    // 6, not 7: ord_1042's late box_received is dropped as stale before the flag matters.
    expect(r.decisions.filter((d) => d.reason === 'flag_off')).toHaveLength(6);
  });

  it('needsAttention off: no alerts, and the other emails unchanged', () => {
    const r = run(realEvents(), { flags: { needsAttention: false } });
    expect(sentBy(r, ['attention'])).toEqual([]);
    expect(sentBy(r, ['received', 'ready', 'shipped'])).toEqual(sentBy(full, ['received', 'ready', 'shipped']));
    expect(byEvent(r, 'evt_0005')).toEqual(['2026-12-03T04:12:40.000Z dropped flag_off ord_1042 attention evt_0005']);
  });

  it('needsAttention off: the ready email does not name unrecovered items', () => {
    const r = runSyn([counted('2026-12-08T15:00:00Z'), attention('2026-12-08T16:00:00Z'), ready('2026-12-10T15:00:00Z')], {
      flags: { needsAttention: false },
    });
    expect(imm(r).map((d) => d.email)).toEqual(['ready']);
    expect(imm(r)[0]!.message).toMatchObject({ partial: true, unrecovered: [] });
  });

  it('digest off: immediate emails unchanged', () => {
    expect(sends(run(realEvents(), { flags: { digest: false } }))).toEqual(sends(full));
  });
});
