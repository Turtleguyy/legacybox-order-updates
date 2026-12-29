import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { main, type LogEntry } from '../src/cli.ts';
import { run } from '../src/engine.ts';
import { EVENTS_PATH, realEvents } from './helpers.ts';

describe('CLI', () => {
  const out = mkdtempSync(join(tmpdir(), 'order-updates-'));
  main(['--events', EVENTS_PATH.pathname, '--out', out]);
  const log: LogEntry[] = JSON.parse(readFileSync(join(out, 'sent-log.json'), 'utf8'));
  const engine = run(realEvents());

  it('writes one HTML file per email sent: 7 immediate and 2 digests', () => {
    const files = readdirSync(join(out, 'emails'));
    expect(files).toHaveLength(9);
    expect(files.filter((f) => f.includes('_digest_'))).toHaveLength(2);
    for (const f of files) expect(readFileSync(join(out, 'emails', f), 'utf8').startsWith('<!DOCTYPE html>')).toBe(true);
  });

  it("writes a sent log that matches the engine's decisions", () => {
    expect(log.map(({ subject, file, ...d }) => d)).toEqual(engine.decisions.map(({ message, ...d }) => d));
    for (const d of log.filter((x) => x.outcome === 'sent')) {
      expect(d.subject).toBeTruthy();
      expect(existsSync(join(out, d.file!))).toBe(true);
    }
  });

  it('writes an index page linking every email', () => {
    const index = readFileSync(join(out, 'index.html'), 'utf8');
    for (const d of log.filter((x) => x.file)) expect(index).toContain(`href="${d.file}"`);
  });

  it('honors --until', () => {
    // One counted event, whose digest is due at 6pm Central (00:00Z).
    const dir = mkdtempSync(join(tmpdir(), 'order-updates-'));
    const events = join(dir, 'events.json');
    const counted = { event_id: 'evt_1', order_id: 'ord_1', customer_id: 'cus_88', type: 'items_counted', occurred_at: '2026-12-08T15:00:00Z', data: { counts: { VHS: 1 } } };
    writeFileSync(events, JSON.stringify([counted]));
    const count = (...extra: string[]) => {
      main(['--events', events, '--out', join(dir, 'out'), ...extra]);
      return readdirSync(join(dir, 'out', 'emails')).length;
    };
    expect(count()).toBe(1);
    expect(count('--until', '2026-12-08T23:59:59Z')).toBe(0);
  });
});
