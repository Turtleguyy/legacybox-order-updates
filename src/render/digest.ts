import type { DigestMessage, ItemRef } from '../messages.ts';
import { emailPage, h1, html, p, raw, type RenderedEmail } from './layout.ts';
import { countNoun, joinList, noun, orderName, quoted } from './words.ts';

export function renderDigest(m: DigestMessage): RenderedEmail {
  const { done, total } = m.progress;
  const order = orderName(m.orderId);
  // Every item digitized is not the same as ready: say what's true, and what's next.
  const allDigitized = total > 0 && done >= total;
  const headline = allDigitized ? `All ${total} ${total === 1 ? 'item' : 'items'} digitized` : `${done} of ${total} done`;

  const subject = m.goodNews.length
    ? `Good news: ${joinList(m.goodNews.map(quoted))} ${m.goodNews.length === 1 ? 'is' : 'are'} done (${order})`
    : m.digitized.length
      ? `Today's progress: ${headline} (${order})`
      : `We've counted your ${total} ${total === 1 ? 'item' : 'items'} (${order})`;

  const body = [
    html`<p style="margin:0 0 4px;font-family:Helvetica,Arial,sans-serif;font-size:13px;color:#7a7067;">${longDate(m.date)} · ${order}</p>`,
    h1(m.digitized.length ? headline : `We've counted your ${total} ${total === 1 ? 'item' : 'items'}`),
    progressBar(done, total),
    allDigitized && m.digitized.length
      ? p(
          m.readyEmail
            ? html`Every item has been digitized. We'll email you as soon as your memories are ready in your library.`
            : html`Every item has been digitized. Next, we'll get your memories ready in your library.`,
        )
      : '',
    m.goodNews.map((i) =>
      html`<div style="margin:0 0 16px;padding:12px 16px;border-left:3px solid #4a7c59;background:#f1f7f2;"><strong>Good news:</strong> ${goodNewsLine(i)}</div>`,
    ).join(''),
    m.digitized.length ? digitizedSection(m.digitized) : '',
    m.counted ? countedSection(m.counted, total) : '',
    m.lookingAfter
      ? p(
          html`We're still looking after ${m.lookingAfter === 1 ? 'the item' : `the ${m.lookingAfter} items`} we wrote to you about. We'll be in touch as soon as we know more.`,
        )
      : '',
    trackerSection(m.tracker),
  ].join('\n');

  return emailPage(subject, body);
}

function digitizedSection(items: ItemRef[]): string {
  const labeled = items.filter((i) => i.label);
  const unlabeled = items.filter((i) => !i.label);
  const lines = labeled.map((i) => i.label);
  if (unlabeled.length) {
    const summary = unlabeledSummary(unlabeled);
    lines.push(labeled.length ? `Plus ${summary}` : summary);
  }
  return (
    p(html`Today we finished ${items.length === 1 ? 'one item' : `${items.length} items`}:`) +
    html`<ul style="margin:0 0 16px;padding-left:20px;">${lines.map((l) => raw(html`<li>${l}</li>`))}</ul>`
  );
}

/** "8 VHS tapes and 1 MiniDV tape", formats in order of first appearance (SPEC D8). */
export function unlabeledSummary(items: ItemRef[]): string {
  const counts = new Map<string, number>();
  for (const i of items) counts.set(i.format, (counts.get(i.format) ?? 0) + 1);
  return joinList([...counts].map(([format, n]) => countNoun(n, format)));
}

function countedSection(counted: Record<string, number>, total: number): string {
  const parts = Object.entries(counted)
    .filter(([, n]) => n > 0)
    .map(([format, n]) => countNoun(n, format));
  return p(
    html`We've unpacked your box and counted everything: ${joinList(parts)}. That's ${total} ${total === 1 ? 'item' : 'items'} in all. You'll get a short update each evening while we work.`,
  );
}

function goodNewsLine(i: ItemRef): string {
  return i.label
    ? html`“${i.label}” is done and safely digitized.`
    : html`the ${noun(i.format)} we wrote to you about is done and safely digitized.`;
}

function progressBar(done: number, total: number): string {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  const cell = (width: number, color: string) =>
    width > 0 ? `<td width="${width}%" style="background:${color};height:8px;font-size:0;line-height:0;">&nbsp;</td>` : '';
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;border-radius:4px;overflow:hidden;"><tr>${cell(pct, '#4a7c59')}${cell(100 - pct, '#e6e0d8')}</tr></table>`;
}

const MARKS = {
  done: { mark: '✓', color: '#4a7c59', note: '' },
  in_progress: { mark: '●', color: '#b8860b', note: ' (in progress)' },
  upcoming: { mark: '○', color: '#b5aca2', note: '' },
} as const;

function trackerSection(steps: DigestMessage['tracker']): string {
  const rows = steps.map((s) => {
    const { mark, color, note } = MARKS[s.status];
    return raw(
      html`<tr><td style="width:24px;color:${color};font-size:15px;">${mark}</td><td style="color:${s.status === 'upcoming' ? '#9a9087' : '#2b2622'};">${s.label}${note}</td></tr>`,
    );
  });
  return html`<table role="presentation" cellpadding="0" cellspacing="0" data-tracker style="margin:8px 0 0;font-family:Helvetica,Arial,sans-serif;font-size:14px;line-height:1.9;">${rows}</table>`;
}

function longDate(date: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' }).format(
    new Date(`${date}T12:00:00Z`),
  );
}
