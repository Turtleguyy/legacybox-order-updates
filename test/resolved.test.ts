import { describe, expect, it } from 'vitest';
import type { RunOptions } from '../src/engine.ts';
import type { OrderEvent } from '../src/events.ts';
import { renderEmail } from '../src/render/index.ts';
import { ev, realEvents, run } from './helpers.ts';

// cus_77 is in New York (UTC-5 in December).
const item = { item_id: 'itm_9', format: 'VHS', label: 'Graduation' };
const counted = ev('items_counted', '2026-12-08T15:00:00Z', { counts: { VHS: 2 } });
const attention = (at: string, data = {}) => ev('item_needs_attention', at, { ...item, reason: 'cannot_play_mold', ...data });
const digitized = (at: string, data = {}) => ev('item_digitized', at, { ...item, ...data });
const ready = (at: string) => ev('order_ready', at);
const noDigest: RunOptions = { customerEmails: { cus_77: ['ready'] } };

const resolved = (r: ReturnType<typeof run>) =>
  r.decisions.filter((d) => d.email === 'resolved').map((d) => [d.at, d.outcome, d.reason].filter(Boolean).join(' '));
const emailOf = (r: ReturnType<typeof run>) => {
  const { subject, html } = renderEmail(r.sent.find((d) => d.email === 'resolved')!.message!);
  return { subject, text: html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') };
};

describe('good news without a digest (SPEC D15)', () => {
  const alerted = [counted, attention('2026-12-08T16:00:00Z')]; // 11:00 NY: sent

  it('is sent right away, even overnight, once', () => {
    const events = [...alerted, digitized('2026-12-09T07:00:00Z'), digitized('2026-12-09T16:00:00Z')];
    const r = run(events, noDigest);
    expect(resolved(r)).toEqual(['2026-12-09T07:00:00.000Z sent']);
    expect(emailOf(r).subject).toBe('Good news: “Graduation” is done (order #test)');
    expect(emailOf(r).text).toContain('Your VHS tape labeled “Graduation” is done and safely digitized.');
    expect(emailOf(r).text).not.toContain('recover');
  });

  it('is left to the digest for customers who get it', () => {
    const r = run([...alerted, digitized('2026-12-08T17:00:00Z')]);
    expect(resolved(r)).toEqual([]);
    expect(r.sent.find((d) => d.email === 'digest')!.message).toMatchObject({ goodNews: [{ label: 'Graduation' }] });
    expect(resolved(run(realEvents()))).toEqual([]);
  });

  it('is not sent if the alert was never sent', () => {
    const r = run([counted, attention('2026-12-09T03:00:00Z'), digitized('2026-12-09T11:00:00Z')], noDigest);
    expect(r.sent.map((d) => d.email)).toEqual([]);
  });

  it('names an unlabeled item by its format', () => {
    const r = run([counted, attention('2026-12-08T16:00:00Z', { label: '' }), digitized('2026-12-08T17:00:00Z', { label: '' })], noDigest);
    expect(emailOf(r).subject).toBe('Good news: your VHS tape is done (order #test)');
    expect(emailOf(r).text).toContain('The VHS tape we wrote to you about is done');
  });

  it('escapes the label once', () => {
    const label = { label: "Mom & Dad's <3" };
    const r = run([counted, attention('2026-12-08T16:00:00Z', label), digitized('2026-12-08T17:00:00Z', label)], noDigest);
    const { html } = renderEmail(r.sent.find((d) => d.email === 'resolved')!.message!);
    expect(html).not.toContain('<3');
    expect(html).not.toContain('&amp;amp;');
    expect(html).not.toContain('&amp;lt;');
  });

  it('stops with the needsAttention flag, not the digest flag', () => {
    const events = [...alerted, digitized('2026-12-08T17:00:00Z')];
    expect(resolved(run(events, { ...noDigest, flags: { needsAttention: false } }))).toEqual([]);
    expect(resolved(run(events, { ...noDigest, flags: { digest: false } }))).toEqual(['2026-12-08T17:00:00.000Z sent']);
  });
});

describe('an item recovered after the ready email (SPEC D15)', () => {
  const recovered = (events: OrderEvent[], options?: RunOptions) => run([counted, ...events], options);

  it.each([
    ['gets the digest', {}],
    ['turned the digest off', noDigest],
  ])('is sent to a customer who %s, and corrects what the ready email said', (_who, options) => {
    const r = recovered([attention('2026-12-08T16:00:00Z'), ready('2026-12-10T15:00:00Z'), digitized('2026-12-11T15:00:00Z')], options);
    expect(resolved(r)).toEqual(['2026-12-11T15:00:00.000Z sent']);
    expect(emailOf(r).text).toContain("we hadn't been able to recover it");
  });

  it('is sent when the alert itself came after the ready email', () => {
    const r = recovered([ready('2026-12-10T15:00:00Z'), attention('2026-12-10T16:00:00Z'), digitized('2026-12-11T15:00:00Z')]);
    expect(resolved(r)).toEqual(['2026-12-11T15:00:00.000Z sent']);
    expect(emailOf(r).text).not.toContain('recover');
  });

  it('is left to a ready email still held for the morning', () => {
    const r = recovered([attention('2026-12-08T16:00:00Z'), ready('2026-12-09T07:00:00Z'), digitized('2026-12-09T10:00:00Z')]);
    expect(resolved(r)).toEqual(['2026-12-09T10:00:00.000Z dropped covered_by_ready']);
    expect(r.sent.find((d) => d.email === 'ready')!.message).toMatchObject({ partial: false, unrecovered: [] });
  });

  it('sends nothing for an item they never heard about', () => {
    expect(resolved(recovered([ready('2026-12-10T15:00:00Z'), digitized('2026-12-11T15:00:00Z')]))).toEqual([]);
  });
});

describe('good news left to a digest that never carried it (SPEC D15)', () => {
  // 11:00 NY: alert sent. Next day, digitized and ready before the 6pm Central cutoff (00:00Z).
  const events = [
    counted,
    attention('2026-12-08T16:00:00Z'),
    digitized('2026-12-09T16:00:00Z'),
    ready('2026-12-09T18:00:00Z'),
  ];
  const noReady: RunOptions = { customerEmails: { cus_77: ['digest'] } };

  it('is sent at the cutoff when the digest is dropped as stale and the ready email is off', () => {
    const r = run(events, noReady);
    expect(r.decisions.slice(-2).map((d) => `${d.at} ${d.outcome} ${d.email}`)).toEqual([
      '2026-12-10T00:00:00.000Z dropped digest',
      '2026-12-10T00:00:00.000Z sent resolved',
    ]);
    expect(emailOf(r).text).not.toContain('recover');
  });

  it('is left to the ready email for customers who get it', () => {
    const r = run(events);
    expect(resolved(r)).toEqual([]);
    expect(r.sent.at(-1)).toMatchObject({ email: 'ready', message: { partial: false } });
  });

  it('is sent once when both the digest and the ready email are off', () => {
    expect(resolved(run(events, { customerEmails: { cus_77: [] } }))).toEqual(['2026-12-09T16:00:00.000Z sent']);
  });

  it('is sent when the digest goes out with only other news', () => {
    const recount = ev('items_counted', '2026-12-09T19:00:00Z', { counts: { VHS: 1 } });
    const r = run([...events, recount], noReady);
    expect(r.sent.slice(-2).map((d) => d.email)).toEqual(['digest', 'resolved']);
    expect(r.sent.at(-2)!.message).toMatchObject({ goodNews: [] });
  });

  it('is sent when the digest flag is off and the ready email is off', () => {
    const r = run(events.slice(0, 3), { ...noReady, flags: { digest: false } });
    expect(resolved(r)).toEqual(['2026-12-10T00:00:00.000Z sent']);
  });

  it('is not repeated when the digest did carry it', () => {
    const r = run(events.slice(0, 3), noReady);
    expect(resolved(r)).toEqual([]);
    expect(r.sent.at(-1)!.message).toMatchObject({ email: 'digest', goodNews: [{ label: 'Graduation' }] });
  });
});
