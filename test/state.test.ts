import { describe, expect, it } from 'vitest';
import { progress, replayState } from '../src/state.ts';
import { ev, realEvents } from './helpers.ts';

describe('order state from events.json', () => {
  const { orders, timeline } = replayState(realEvents());
  const order = (id: string) => orders.get(id)!;
  const staleIds = timeline.filter((t) => t.stale).map((t) => t.event.eventId);

  it('builds three orders, with cus_77 owning two of them', () => {
    expect([...orders.keys()].sort()).toEqual(['ord_1042', 'ord_1043', 'ord_2001']);
    expect(order('ord_1042').customerId).toBe('cus_77');
    expect(order('ord_1043').customerId).toBe('cus_77');
    expect(order('ord_2001').customerId).toBe('cus_88');
  });

  it('ord_2001: quality checked arriving after ready leaves the digital track at ready', () => {
    expect(order('ord_2001').digital).toBe('ready');
    expect(order('ord_2001').physical).toBe('shipped_back');
  });

  it('ord_1042: box received after counted is stale, and received was already implied', () => {
    const events = realEvents();
    const before = replayState(events.slice(0, events.findIndex((e) => e.eventId === 'evt_0002') + 1));
    expect(before.orders.get('ord_1042')!.received).toBe(true);
    expect(before.orders.get('ord_1042')!.physical).toBe('counted');

    expect(staleIds).toContain('evt_0001');
    expect(order('ord_1042').physical).toBe('shipped_back');
    expect(order('ord_1042').digital).toBe('ready');
  });

  it('ord_2001: itm_10, digitized after the cutoff but before ready arrived, is not stale', () => {
    expect(staleIds).not.toContain('evt_0123');
  });

  it('marks only the late box_received as stale in this data', () => {
    expect(staleIds).toEqual(['evt_0001']);
  });

  it('ord_1043: 142 expected, 96 digitized, itm_88 still needs attention', () => {
    const o = order('ord_1043');
    expect(o.expected).toEqual({ VHS: 120, '8mm film': 12, photos: 10 });
    expect(progress(o)).toEqual({ done: 96, total: 142 });
    expect(o.items.get('itm_88')).toMatchObject({ status: 'needs_attention', attentionReason: 'cannot_play_mold' });
    expect([...o.items.values()].filter((i) => i.status === 'needs_attention')).toHaveLength(1);
    expect(o.digital).toBe('digitizing');
    expect(o.physical).toBe('counted');
  });

  it('ord_1042 itm_3 "Wedding" goes from needs attention to digitized', () => {
    const events = realEvents();
    const attentionAt = events.findIndex((e) => e.eventId === 'evt_0005');
    const mid = replayState(events.slice(0, attentionAt + 1)).orders.get('ord_1042')!;
    expect(mid.items.get('itm_3')).toMatchObject({ status: 'needs_attention', label: 'Wedding' });

    expect(order('ord_1042').items.get('itm_3')).toMatchObject({
      status: 'digitized',
      label: 'Wedding',
      attentionReason: 'tape_broken_repairing',
    });
    expect(progress(order('ord_1042'))).toEqual({ done: 6, total: 6 });
  });

  it("tracks cus_77's two orders independently", () => {
    expect(progress(order('ord_1042'))).toEqual({ done: 6, total: 6 });
    expect(progress(order('ord_1043'))).toEqual({ done: 96, total: 142 });
    const ids1042 = new Set(order('ord_1042').items.keys());
    // Item ids repeat across orders (itm_1 is in both) without mixing.
    expect(ids1042.has('itm_1') && order('ord_1043').items.has('itm_1')).toBe(true);
    expect(order('ord_1042').items.get('itm_1')!.label).toBe('Christmas 1994');
    expect(order('ord_1043').items.get('itm_1')!.label).toBe('');
  });
});

describe('order state, synthetic', () => {
  const d = { item_id: 'itm_1', format: 'VHS', label: '' };

  it('digitizing first implies received, and the physical track stays at none', () => {
    const { orders, timeline } = replayState([ev('item_digitized', '2026-12-01T10:00:00Z', d)]);
    const o = orders.get('ord_test')!;
    expect(o).toMatchObject({ received: true, physical: 'none', digital: 'digitizing' });
    expect(timeline[0]!.stale).toBe(false);
  });

  it('box received after digitizing (no counted) is stale', () => {
    const { timeline } = replayState([
      ev('item_digitized', '2026-12-01T10:00:00Z', d),
      ev('box_received', '2026-12-01T09:00:00Z'),
    ]);
    expect(timeline.map((t) => t.stale)).toEqual([false, true]);
  });

  it('box received first is not stale', () => {
    const { timeline } = replayState([ev('box_received', '2026-12-01T09:00:00Z')]);
    expect(timeline[0]!.stale).toBe(false);
  });

  it('tracks are independent: shipped back does not make ready stale, and vice versa', () => {
    const { orders, timeline } = replayState([
      ev('box_shipped_back', '2026-12-01T10:00:00Z'),
      ev('order_ready', '2026-12-01T11:00:00Z'),
    ]);
    expect(timeline.map((t) => t.stale)).toEqual([false, false]);
    expect(orders.get('ord_test')).toMatchObject({ physical: 'shipped_back', digital: 'ready' });
  });

  it('counted after shipped back is stale; digitized after ready is stale but still counts as digitized', () => {
    const { orders, timeline } = replayState([
      ev('box_shipped_back', '2026-12-01T10:00:00Z'),
      ev('items_counted', '2026-12-01T09:00:00Z', { counts: { VHS: 1 } }),
      ev('order_ready', '2026-12-01T11:00:00Z'),
      ev('item_digitized', '2026-12-01T10:30:00Z', d),
    ]);
    expect(timeline.map((t) => t.stale)).toEqual([false, true, false, true]);
    const o = orders.get('ord_test')!;
    expect(o.physical).toBe('shipped_back');
    expect(progress(o)).toEqual({ done: 1, total: 1 });
  });

  it('a second item_digitized for the same item (new event_id) is stale', () => {
    const { orders, timeline } = replayState([
      ev('items_counted', '2026-12-04T09:00:00Z', { counts: { VHS: 2 } }),
      ev('item_digitized', '2026-12-04T10:00:00Z', d),
      ev('item_digitized', '2026-12-05T10:00:00Z', d),
    ]);
    expect(timeline.map((t) => t.stale)).toEqual([false, false, true]);
    expect(progress(orders.get('ord_test')!)).toEqual({ done: 1, total: 2 });
  });

  it('needs attention after the item is digitized is stale and does not undo it', () => {
    const { orders, timeline } = replayState([
      ev('item_digitized', '2026-12-01T10:00:00Z', d),
      ev('item_needs_attention', '2026-12-01T09:00:00Z', { ...d, reason: 'cannot_play_mold' }),
    ]);
    expect(timeline.map((t) => t.stale)).toEqual([false, true]);
    expect(orders.get('ord_test')!.items.get('itm_1')!.status).toBe('digitized');
  });

  it('keeps a label from an earlier event when a later one has none', () => {
    const { orders } = replayState([
      ev('item_needs_attention', '2026-12-01T09:00:00Z', { ...d, label: 'Wedding', reason: 'x' }),
      ev('item_digitized', '2026-12-01T10:00:00Z', d),
    ]);
    expect(orders.get('ord_test')!.items.get('itm_1')!.label).toBe('Wedding');
  });

  it('rejects an order that changes customer', () => {
    expect(() =>
      replayState([
        ev('box_received', '2026-12-01T09:00:00Z', {}, { customer: 'cus_77' }),
        ev('order_ready', '2026-12-01T10:00:00Z', {}, { customer: 'cus_88' }),
      ]),
    ).toThrow(/belongs to ord_test\/cus_88, not ord_test\/cus_77/);
  });
});
