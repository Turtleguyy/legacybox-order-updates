import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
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

  it('writes one HTML file per email sent: 8 immediate and 9 digests', () => {
    const files = readdirSync(join(out, 'emails'));
    expect(files).toHaveLength(17);
    expect(files.filter((f) => f.includes('_digest_'))).toHaveLength(9);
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
    const early = mkdtempSync(join(tmpdir(), 'order-updates-'));
    main(['--events', EVENTS_PATH.pathname, '--out', early, '--until', '2026-12-06T12:00:00Z']);
    expect(readdirSync(join(early, 'emails'))).toHaveLength(16);
  });
});
