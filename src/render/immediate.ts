import type { ImmediateMessage } from '../messages.ts';
import { ATTENTION_REASON_FALLBACK, ATTENTION_REASONS, FORMAT_NOUN_FALLBACK, FORMAT_NOUNS, HELP_ASK } from '../rules.ts';
import { emailPage, h1, html, p, raw, type RenderedEmail } from './layout.ts';
import { itemName, orderName } from './words.ts';

export function renderImmediate(m: ImmediateMessage): RenderedEmail {
  const order = orderName(m.orderId);
  switch (m.email) {
    case 'received':
      return emailPage(
        `We've got your box (${order})`,
        h1("We've got your box") +
          p(html`It arrived safely at our studio. Next, we'll count everything inside, and you'll get a short update each evening while we work.`),
      );

    case 'shipped':
      return emailPage(
        `Your originals are on their way back (${order})`,
        h1('Your originals are on their way back') +
          p(html`We've packed up everything you sent us and it's headed home to you.`),
      );

    case 'ready': {
      const lost = m.unrecovered.length
        ? html`<div style="margin:8px 0 16px;padding:16px;border-left:3px solid #b8860b;background:#fbf7ef;">
<p style="margin:0 0 8px;">We weren't able to recover ${m.unrecovered.length === 1 ? 'one item' : `${m.unrecovered.length} items`}:</p>
<ul style="margin:0 0 8px;padding-left:20px;">${m.unrecovered.map((i) => raw(html`<li>${itemName(i)}</li>`))}</ul>
<p style="margin:0;">We know ${m.unrecovered.length === 1 ? 'it' : 'they'} may matter a great deal. ${HELP_ASK}</p>
</div>`
        : '';
      return emailPage(
        `Your memories are ready (${order})`,
        h1('Your memories are ready') +
          p(
            m.partial
              ? html`Everything we could digitize is now in your library, ready to watch, download and share.`
              : html`Everything from your order is now in your library, ready to watch, download and share.`,
          ) +
          lost,
      );
    }

    case 'attention': {
      const [one, many] = FORMAT_NOUNS[m.item.format] ?? FORMAT_NOUN_FALLBACK;
      const name = m.item.label
        ? html`your ${one} labeled <strong>“${m.item.label}”</strong>`
        : html`one of your ${many}`;
      const reason = ATTENTION_REASONS[m.reason] ?? ATTENTION_REASON_FALLBACK;
      return emailPage(
        `An update about ${m.item.label ? `“${m.item.label}”` : 'one of your items'} (${order})`,
        h1('We wanted you to hear this from us') +
          p(html`We've run into a problem with ${raw(name)}.`) +
          p(html`${reason}`) +
          p(html`We know this might be the only copy. ${HELP_ASK}`) +
          p(html`Everything else in your order is carrying on as normal.`),
      );
    }
  }
}
