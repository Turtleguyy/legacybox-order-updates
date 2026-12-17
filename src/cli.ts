// Replays events.json and writes every email as HTML, plus the sent log.
//
//   npm run emails -- [--events events.json] [--out out] [--until 2026-12-06T12:00:00Z]

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { run, type Decision } from './engine.ts';
import { loadEvents } from './events.ts';
import { html, raw } from './render/layout.ts';
import { renderEmail } from './render/index.ts';
import { customerTimeZone } from './time.ts';

export interface LogEntry extends Omit<Decision, 'message'> {
  subject?: string;
  /** The rendered email, relative to the output folder. */
  file?: string;
}

export function main(argv: string[]): { log: LogEntry[]; outDir: string } {
  const { values } = parseArgs({
    args: argv,
    options: {
      events: { type: 'string', default: 'events.json' },
      out: { type: 'string', default: 'out' },
      until: { type: 'string' },
    },
  });
  const outDir = values.out;
  const result = run(loadEvents(values.events), values.until ? { until: values.until } : {});

  rmSync(join(outDir, 'emails'), { recursive: true, force: true });
  mkdirSync(join(outDir, 'emails'), { recursive: true });

  const log: LogEntry[] = result.decisions.map(({ message, ...d }) => {
    if (d.outcome !== 'sent' || !message) return d;
    const email = renderEmail(message);
    const file = `emails/${d.at.slice(0, 19).replaceAll(':', '')}Z_${d.key!.replaceAll(':', '_')}.html`;
    writeFileSync(join(outDir, file), email.html);
    return { ...d, subject: email.subject, file };
  });

  writeFileSync(join(outDir, 'sent-log.json'), JSON.stringify(log, null, 2) + '\n');
  writeFileSync(join(outDir, 'index.html'), indexPage(log));
  return { log, outDir };
}

/** A page listing every email sent, for review. */
function indexPage(log: LogEntry[]): string {
  const sent = log.filter((d) => d.file);
  const rows = sent.map((d) => {
    const { timeZone } = customerTimeZone(d.customerId);
    const local = new Intl.DateTimeFormat('en-US', {
      timeZone,
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(new Date(d.at));
    return raw(
      html`<tr><td>${d.at.slice(0, 16).replace('T', ' ')}Z</td><td>${local}</td><td>${d.orderId}</td><td>${d.email}</td><td><a href="${d.file}">${d.subject}</a></td></tr>`,
    );
  });
  const dropped = log.filter((d) => d.outcome !== 'sent').length;
  return html`<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Order updates: ${sent.length} emails</title>
<style>body{font:14px/1.5 system-ui,sans-serif;margin:24px;color:#2b2622}table{border-collapse:collapse}td,th{padding:4px 12px;border-bottom:1px solid #e6e0d8;text-align:left;vertical-align:top}</style>
</head>
<body>
<h1>${sent.length} emails sent</h1>
<p>${dropped} other decisions (held or dropped, with reasons) are in <a href="sent-log.json">sent-log.json</a>.</p>
<table><tr><th>Sent (UTC)</th><th>Customer local</th><th>Order</th><th>Kind</th><th>Subject</th></tr>${rows}</table>
</body>
</html>
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { log, outDir } = main(process.argv.slice(2));
  const sent = log.filter((d) => d.file).length;
  console.log(`${sent} emails written to ${join(outDir, 'emails')}; ${log.length} decisions in ${join(outDir, 'sent-log.json')}`);
  console.log(`Open ${join(outDir, 'index.html')} to browse them.`);
}
