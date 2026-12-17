import { describe, expect, it } from 'vitest';
import { dedupe, EventFormatError, parseEvents, withArrival } from '../src/events.ts';
import { ev, realEvents } from './helpers.ts';

describe('loading events.json', () => {
  const events = realEvents();

  it('reads all 134 raw events', () => {
    expect(events).toHaveLength(134);
  });

  it('keeps 126 unique events and the first copy of each of the 8 duplicate ids', () => {
    const { unique, duplicates } = dedupe(events);
    expect(unique).toHaveLength(126);
    expect(duplicates.map((d) => d.event.eventId)).toEqual([
      'evt_0004', 'evt_0125', 'evt_0067', 'evt_0078', 'evt_0088', 'evt_0089', 'evt_0093', 'evt_0107',
    ]);
    expect(duplicates.every((d) => d.identical)).toBe(true);
    for (const { event } of duplicates) {
      expect(unique.filter((e) => e.eventId === event.eventId)).toHaveLength(1);
    }
    // The kept copy is the first one in the file.
    const firstReady = events.findIndex((e) => e.eventId === 'evt_0125');
    expect(unique).toContain(events[firstReady]);
  });

  it('gives exactly the 5 late events an arrival later than when they occurred', () => {
    const arrived = withArrival(dedupe(events).unique);
    const late = arrived.filter((a) => a.late);
    expect(late.map((a) => a.event.eventId)).toEqual(['evt_0124', 'evt_0001', 'evt_0080', 'evt_0083', 'evt_0086']);
    for (const a of arrived) {
      expect(a.arrivedAt > a.event.occurredAt).toBe(a.late);
    }
    // ord_1042's box_received occurred on Dec 1 but arrived after its order_ready on Dec 4.
    const received = late.find((a) => a.event.eventId === 'evt_0001')!;
    expect(new Date(received.arrivedAt).toISOString()).toBe('2026-12-04T15:27:00.000Z');
  });

  it('dedupes before the clock: only the duplicate copy of evt_0067 is out of order', () => {
    const rawLate = withArrival(events).filter((a) => a.late).map((a) => a.event.eventId);
    expect(rawLate).toContain('evt_0067');
    expect(withArrival(dedupe(events).unique).find((a) => a.event.eventId === 'evt_0067')!.late).toBe(false);
  });

  it('never moves the arrival clock backward', () => {
    const arrived = withArrival(dedupe(events).unique);
    for (let i = 1; i < arrived.length; i++) {
      expect(arrived[i]!.arrivedAt).toBeGreaterThanOrEqual(arrived[i - 1]!.arrivedAt);
    }
  });
});

describe('dedupe', () => {
  it('flags a reused event_id whose content differs', () => {
    const a = ev('box_received', '2026-12-01T10:00:00Z', {}, { id: 'x' });
    const b = ev('order_ready', '2026-12-01T11:00:00Z', {}, { id: 'x' });
    const { unique, duplicates } = dedupe([a, b]);
    expect(unique).toEqual([a]);
    expect(duplicates).toEqual([{ event: b, identical: false }]);
  });
});

describe('malformed events', () => {
  const good = {
    event_id: 'e1', order_id: 'o1', customer_id: 'c1', type: 'box_received',
    occurred_at: '2026-12-01T10:00:00Z', data: {},
  };
  const parse = (patch: Record<string, unknown>) => () => parseEvents([{ ...good, ...patch }]);

  it('accepts a well-formed event', () => {
    expect(parse({})()).toHaveLength(1);
  });

  it.each([
    [{ event_id: undefined }, /events\[0\]: event_id must be a string/],
    [{ event_id: '' }, /event_id must not be empty/],
    [{ occurred_at: 'yesterday' }, /\(e1\): occurred_at is not an ISO 8601 time/],
    [{ occurred_at: '2026-12-01T10:00:00' }, /occurred_at is not an ISO 8601 time with a zone/],
    [{ type: 'box_lost' }, /unknown type "box_lost"/],
    [{ type: 'items_counted', data: {} }, /data.counts must be an object/],
    [{ type: 'items_counted', data: { counts: { VHS: -1 } } }, /data.counts.VHS must be a whole number/],
    [{ type: 'item_digitized', data: { format: 'VHS' } }, /data.item_id must be a string/],
    [{ type: 'item_needs_attention', data: { item_id: 'i', format: 'VHS' } }, /data.reason must be a string/],
  ])('rejects %o with a clear error', (patch, message) => {
    expect(parse(patch)).toThrow(EventFormatError);
    expect(parse(patch)).toThrow(message);
  });

  it('rejects a file that is not an array', () => {
    expect(() => parseEvents({})).toThrow('expected a JSON array');
  });
});
