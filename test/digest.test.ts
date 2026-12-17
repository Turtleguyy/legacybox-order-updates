import { describe, expect, it } from 'vitest';
import { run, type Decision, type RunOptions } from '../src/engine.ts';
import type { OrderEvent } from '../src/events.ts';
import type { DigestMessage, ItemRef } from '../src/messages.ts';
import { renderDigest, unlabeledSummary } from '../src/render/digest.ts';
import { ev, realEvents } from './helpers.ts';

const digests = (r: ReturnType<typeof run>) =>
  r.sent.filter((d): d is Decision & { message: DigestMessage } => d.message?.email === 'digest');
const summary = (r: ReturnType<typeof run>) =>
  digests(r).map(({ message: m }) => `${m.orderId} ${m.date} ${m.progress.done}/${m.progress.total}`);
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ');
const find = (r: ReturnType<typeof run>, orderId: string, date: string) =>
  digests(r).find((d) => d.orderId === orderId && d.message.date === date)!;

describe('digests on events.json', () => {
  const r = run(realEvents());

  it('sends exactly the 9 digests in the spec', () => {
    expect(summary(r)).toEqual([
      'ord_2001 2026-11-30 0/10',
      'ord_2001 2026-12-01 9/10',
      'ord_1042 2026-12-01 0/6',
      'ord_1042 2026-12-02 5/6',
      'ord_1043 2026-12-03 0/142',
      'ord_1042 2026-12-03 6/6',
      'ord_1043 2026-12-04 40/142',
      'ord_1043 2026-12-05 78/142',
      'ord_1043 2026-12-06 96/142',
    ]);
  });

  it('sends every digest at 6pm Central (00:00Z in December)', () => {
    for (const d of digests(r)) expect(d.at.endsWith('T00:00:00.000Z')).toBe(true);
  });

  it('sends at most one digest per order per Central day', () => {
    const keys = digests(r).map((d) => `${d.orderId} ${d.message.date}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('sends no digest for ord_1042 on 12-04 or 12-05 (ready, shipped and quality checked are not digest news)', () => {
    expect(digests(r).filter((d) => d.orderId === 'ord_1042' && d.message.date >= '2026-12-04')).toEqual([]);
  });

  it('drops the ord_2001 12-02 digest: itm_10 was fresh on arrival but stale once ready arrived', () => {
    const d = r.decisions.find((x) => x.key === 'digest:ord_2001:2026-12-02')!;
    expect(d).toMatchObject({ outcome: 'dropped', reason: 'stale', at: '2026-12-03T00:00:00.000Z' });
  });

  it('the 12-06 digest for ord_1043 is sent by the end-of-input flush', () => {
    expect(find(r, 'ord_1043', '2026-12-06').at).toBe('2026-12-07T00:00:00.000Z');
    const lastEvent = realEvents().at(-1)!;
    expect(new Date(lastEvent.occurredAt).toISOString()).toBe('2026-12-06T17:26:00.000Z');
  });

  it('with --until before the cutoff, the 12-06 digest does not go out', () => {
    const early = run(realEvents(), { until: '2026-12-06T12:00:00Z' });
    expect(summary(early)).toHaveLength(8);
    expect(summary(early).at(-1)).toBe('ord_1043 2026-12-05 78/142');
  });

  it("ord_1042's first email is the counting digest, and its tracker shows received as done", () => {
    const d = find(r, 'ord_1042', '2026-12-01');
    expect(r.sent.filter((x) => x.orderId === 'ord_1042')[0]).toBe(d);
    expect(d.message.tracker).toEqual([
      { label: 'Box received', status: 'done' },
      { label: 'Items counted', status: 'done' },
      { label: 'Digitizing', status: 'upcoming' },
      { label: 'Memories ready', status: 'upcoming' },
      { label: 'Originals shipped back', status: 'upcoming' },
    ]);
  });

  it('never shows quality checked in the tracker', () => {
    for (const d of digests(r)) {
      expect(d.message.tracker.map((t) => t.label.toLowerCase()).join()).not.toMatch(/quality/);
    }
  });

  it('says "Good news: Wedding" on ord_1042 12-03, after the alert was sent that morning', () => {
    const d = find(r, 'ord_1042', '2026-12-03');
    expect(d.message.goodNews.map((i) => i.label)).toEqual(['Wedding']);
    const html = renderDigest(d.message);
    expect(html.subject).toBe('Good news: “Wedding” is done (order #1042)');
    expect(text(html.html)).toContain('Good news: “Wedding” is done');
  });

  it('shows "we\'re looking after" for the moldy tape on 12-05 and 12-06, without repeating the reason', () => {
    for (const date of ['2026-12-05', '2026-12-06']) {
      const d = find(r, 'ord_1043', date);
      expect(d.message.lookingAfter).toBe(1);
      const t = text(renderDigest(d.message).html);
      expect(t).toContain("We're still looking after the item we wrote to you about");
      expect(t).not.toMatch(/mold/i);
    }
    // 12-04: the alert hadn't been sent yet, so there's nothing to mention.
    expect(find(r, 'ord_1043', '2026-12-04').message.lookingAfter).toBe(0);
  });

  it("gives cus_77's two digests on 12-03 different subjects", () => {
    const subjects = digests(r)
      .filter((d) => d.customerId === 'cus_77' && d.message.date === '2026-12-03')
      .map((d) => renderDigest(d.message).subject);
    expect(subjects).toEqual(['We\'ve counted your 142 items (order #1043)', 'Good news: “Wedding” is done (order #1042)']);
  });

  it('when every item is digitized but ready has not arrived, says so without implying ready', () => {
    const { html } = renderDigest(find(r, 'ord_1042', '2026-12-03').message);
    const t = text(html);
    expect(t).toContain('All 6 items digitized');
    expect(t).toContain("We'll email you as soon as your memories are ready");
    expect(t).not.toContain('6 of 6 done');
    expect(t).not.toContain('now in your library'); // the ready email's wording
  });

  it('a partly digitized order shows "N of M done"', () => {
    expect(text(renderDigest(find(r, 'ord_1042', '2026-12-02').message).html)).toContain('5 of 6 done');
    expect(renderDigest(find(r, 'ord_1043', '2026-12-04').message).subject).toBe("Today's progress: 40 of 142 done (order #1043)");
  });

  it('lists labeled items by name and summarizes the rest, escaped once', () => {
    const d = find(r, 'ord_1042', '2026-12-02');
    const { html } = renderDigest(d.message);
    expect(html).toContain('<li>Beach &#39;91</li>');
    expect(html).toContain('<li>Dad&#39;s films</li>');
    expect(html).toContain('<li>Shoebox, 212 prints</li>');
    expect(html).toContain('<li>Plus 1 VHS tape</li>');
    expect(html).not.toContain('&amp;#39;');
  });

  it('summarizes an unlabeled day by format', () => {
    const { html } = renderDigest(find(r, 'ord_2001', '2026-12-01').message);
    expect(html).toContain('<li>8 VHS tapes and 1 MiniDV tape</li>');
  });

  it('a counting digest lists what was counted', () => {
    const t = text(renderDigest(find(r, 'ord_1043', '2026-12-03').message).html);
    expect(t).toContain('120 VHS tapes, 12 reels of 8mm film and 10 photo batches');
    expect(t).toContain("That's 142 items in all");
  });

  it('digest flag off: no digests, each logged as flag_off, and immediate emails unchanged', () => {
    const off = run(realEvents(), { flags: { digest: false } });
    expect(digests(off)).toEqual([]);
    expect(off.decisions.filter((d) => d.email === 'digest' && d.reason === 'flag_off')).toHaveLength(9);
    const immediate = (x: ReturnType<typeof run>) => x.sent.filter((d) => d.email !== 'digest').map((d) => d.key);
    expect(immediate(off)).toEqual(immediate(r));
  });

  it('needsAttention off: digests show no "looking after" note and no good news', () => {
    const off = run(realEvents(), { flags: { needsAttention: false } });
    expect(digests(off).every((d) => d.message.lookingAfter === 0 && d.message.goodNews.length === 0)).toBe(true);
  });
});

describe('fallback labels', () => {
  const item = (format: string, label = ''): ItemRef => ({ itemId: 'x', format, label });

  it.each([
    [[item('VHS')], '1 VHS tape'],
    [[item('VHS'), item('VHS'), item('VHS')], '3 VHS tapes'],
    [[item('VHS'), item('MiniDV'), item('VHS')], '2 VHS tapes and 1 MiniDV tape'],
    [[item('8mm film'), item('photos'), item('photos')], '1 reel of 8mm film and 2 photo batches'],
    [[item('Betamax'), item('Betamax')], '2 items'],
    [[item('Betamax')], '1 item'],
  ])('%j → %s', (items, expected) => {
    expect(unlabeledSummary(items)).toBe(expected);
  });
});

// --- Synthetic -----------------------------------------------------------------
const d = (id: string, at: string, label = '') => ev('item_digitized', at, { item_id: id, format: 'VHS', label });
const counted = (at: string) => ev('items_counted', at, { counts: { VHS: 3 } });
const synDigests = (events: OrderEvent[], options?: RunOptions) => summary(run(events, options));

describe('digest windows (synthetic)', () => {
  it('an event exactly at the cutoff counts toward that digest; one a second later, the next', () => {
    expect(
      synDigests([counted('2026-12-08T15:00:00Z'), d('a', '2026-12-09T00:00:00Z'), d('b', '2026-12-09T00:00:01Z')]),
    ).toEqual(['ord_test 2026-12-08 1/3', 'ord_test 2026-12-09 2/3']);
  });

  it('uses Central time across DST: the cutoff is 23:00Z in summer', () => {
    const r = run([ev('items_counted', '2026-07-08T15:00:00Z', { counts: { VHS: 1 } })]);
    expect(r.sent.map((x) => x.at)).toEqual(['2026-07-08T23:00:00.000Z']);
  });

  it('a late event is digested by when it arrived, not when it occurred', () => {
    const r = run([counted('2026-12-08T15:00:00Z'), d('a', '2026-12-09T15:00:00Z'), d('b', '2026-12-08T20:00:00Z')]);
    expect(summary(r)).toEqual(['ord_test 2026-12-08 0/3', 'ord_test 2026-12-09 2/3']);
  });

  it('sends no digest for a day with only immediate news', () => {
    expect(synDigests([ev('box_received', '2026-12-08T15:00:00Z')])).toEqual([]);
  });

  it('a stale item re-scan does not trigger a digest', () => {
    expect(
      synDigests([counted('2026-12-08T15:00:00Z'), d('a', '2026-12-08T16:00:00Z'), d('a', '2026-12-09T16:00:00Z')]),
    ).toEqual(['ord_test 2026-12-08 1/3']);
  });

  it('tracker: digitizing with no physical event shows received done and counted not done', () => {
    const r = run([d('a', '2026-12-08T16:00:00Z')]);
    expect(digests(r)[0]!.message.tracker.map((t) => `${t.label}: ${t.status}`)).toEqual([
      'Box received: done',
      'Items counted: upcoming',
      'Digitizing: in_progress',
      'Memories ready: upcoming',
      'Originals shipped back: upcoming',
    ]);
  });

  it('no good news if the alert was never sent (resolved overnight before 8am)', () => {
    const r = run([
      counted('2026-12-08T15:00:00Z'),
      ev('item_needs_attention', '2026-12-09T03:00:00Z', { item_id: 'a', format: 'VHS', label: 'Prom', reason: 'x' }), // 22:00 NY
      d('a', '2026-12-09T11:00:00Z', 'Prom'), // 06:00 NY, before release
    ]);
    const dg = digests(r).find((x) => x.message.date === '2026-12-09')!;
    expect(dg.message.digitized.map((i) => i.label)).toEqual(['Prom']);
    expect(dg.message.goodNews).toEqual([]);
    expect(text(renderDigest(dg.message).html)).not.toContain('Good news');
  });
});
