import { describe, expect, it } from 'vitest';
import { run } from '../src/engine.ts';
import type { ImmediateMessage } from '../src/messages.ts';
import { renderImmediate } from '../src/render/immediate.ts';
import { realEvents } from './helpers.ts';

const ids = { orderId: 'ord_1042', customerId: 'cus_77' };
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('immediate email rendering', () => {
  const sent = run(realEvents()).sent.filter((d) => d.email !== 'digest');
  const rendered = (orderId: string, email: string) =>
    renderImmediate(sent.find((d) => d.orderId === orderId && d.email === email)!.message as ImmediateMessage);

  it('renders every immediate email from events.json as a full HTML page with a subject naming the order', () => {
    for (const d of sent) {
      const r = renderImmediate(d.message as ImmediateMessage);
      expect(r.html.startsWith('<!DOCTYPE html>')).toBe(true);
      expect(r.subject).toContain(`#${d.orderId.replace('ord_', '')}`);
    }
  });

  it('the Wedding alert names the tape, explains the repair, and asks them to get in touch', () => {
    const r = rendered('ord_1042', 'attention');
    expect(r.subject).toBe('An update about “Wedding” (order #1042)');
    const t = text(r.html);
    expect(t).toContain('your VHS tape labeled “Wedding”');
    expect(t).toContain('repairing it by hand');
    expect(t).toContain('Reply or call us so we can help.');
  });

  it('the moldy tape alert falls back to the format when there is no label', () => {
    const r = rendered('ord_1043', 'attention');
    expect(r.subject).toBe('An update about one of your items (order #1043)');
    const t = text(r.html);
    expect(t).toContain('one of your VHS tapes');
    expect(t).toContain('mold');
    expect(t).toContain('Reply or call us so we can help.');
  });

  it("ord_1042's ready email has no couldn't-recover section", () => {
    const t = text(rendered('ord_1042', 'ready').html);
    expect(t).not.toContain("weren't able to recover");
    expect(t).toContain('Everything from your order is now in your library');
  });

  it('a ready email names unrecovered items by label, or by fallback', () => {
    const r = renderImmediate({
      ...ids,
      email: 'ready',
      partial: true,
      unrecovered: [
        { itemId: 'a', format: 'VHS', label: 'Wedding' },
        { itemId: 'b', format: '8mm film', label: '' },
      ],
    });
    const t = text(r.html);
    expect(t).toContain("We weren't able to recover 2 items");
    expect(t).toContain('Wedding');
    expect(t).toContain('1 reel of 8mm film');
    expect(t).toContain('Reply or call us so we can help.');
  });

  it('a ready email with nothing unrecovered is the same with or without the needsAttention flag', () => {
    const on = renderImmediate({ ...ids, email: 'ready', partial: false, unrecovered: [] });
    const offRun = run(realEvents(), { flags: { needsAttention: false } }).sent;
    const off = renderImmediate(offRun.find((d) => d.orderId === 'ord_1042' && d.email === 'ready')!.message as ImmediateMessage);
    expect(off).toEqual(on);
  });

  it('renders unrecovered items as a real list, escaped once', () => {
    const r = renderImmediate({
      ...ids,
      email: 'ready',
      partial: true,
      unrecovered: [{ itemId: 'a', format: 'VHS', label: 'Tom & Jo' }],
    });
    expect(r.html).toContain('<li>Tom &amp; Jo</li>');
    expect(r.html).not.toContain('&lt;li&gt;');
    expect(r.html).not.toContain('&amp;amp;');
  });

  it('with needsAttention off, a ready email for a partial order names nothing but does not claim everything is there', () => {
    const t = text(renderImmediate({ ...ids, email: 'ready', partial: true, unrecovered: [] }).html);
    expect(t).toContain('Everything we could digitize');
    expect(t).not.toContain('Everything from your order');
    expect(t).not.toContain("weren't able to recover");
  });

  it('escapes labels in the body and keeps the subject as plain text', () => {
    const r = renderImmediate({
      ...ids,
      email: 'attention',
      item: { itemId: 'x', format: 'VHS', label: `Dad's <b>"films"</b> & more` },
      reason: 'cannot_play_mold',
    });
    expect(r.html).toContain('Dad&#39;s &lt;b&gt;&quot;films&quot;&lt;/b&gt; &amp; more');
    expect(r.html).not.toContain('<b>"films"</b>');
    expect(r.subject).toBe(`An update about “Dad's <b>"films"</b> & more” (order #1042)`);
  });

  it('uses gentle fallback copy for an unknown reason and format', () => {
    const t = text(
      renderImmediate({ ...ids, email: 'attention', item: { itemId: 'x', format: 'Betamax', label: '' }, reason: 'mystery' })
        .html,
    );
    expect(t).toContain('one of your items');
    expect(t).toContain('needs a closer look');
  });
});
