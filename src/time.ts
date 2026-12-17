// Time zone helpers built on Intl only (SPEC D10).

import { CUSTOMER_TIME_ZONES, FALLBACK_TIME_ZONE } from './rules.ts';

export interface WallTime {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second?: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The wall-clock time at `instant` in `timeZone`. */
export function wallTime(instant: number, timeZone: string): Required<WallTime> {
  const parts: Record<string, number> = {};
  for (const p of formatter(timeZone).formatToParts(instant)) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value);
  }
  return {
    year: parts.year!,
    month: parts.month!,
    day: parts.day!,
    hour: parts.hour!,
    minute: parts.minute!,
    second: parts.second!,
  };
}

/** Minutes the zone is ahead of UTC at `instant` (New York in winter: -300). */
function offsetMinutes(instant: number, timeZone: string): number {
  const w = wallTime(instant, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return Math.round((asUtc - Math.floor(instant / 1000) * 1000) / 60_000);
}

/**
 * The instant when the clock in `timeZone` shows `wall`.
 *
 * Around DST changes: a wall time skipped by spring-forward is moved forward
 * by the size of the gap (02:30 → 03:30), and a repeated one resolves to its
 * first occurrence. The times this system schedules (08:00, 18:00) are never
 * inside a US transition.
 */
export function zonedTimeToUtc(wall: WallTime, timeZone: string): number {
  const naive = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second ?? 0);
  const first = naive - offsetMinutes(naive, timeZone) * 60_000;
  const second = naive - offsetMinutes(first, timeZone) * 60_000;
  if (first === second) return first;
  // The offset changes between the two guesses: pick the candidate that
  // reads back as `wall`, preferring the earlier one.
  const [early, late] = first < second ? [first, second] : [second, first];
  return sameWall(early, wall, timeZone) ? early : late;
}

function sameWall(instant: number, wall: WallTime, timeZone: string): boolean {
  const w = wallTime(instant, timeZone);
  return w.year === wall.year && w.month === wall.month && w.day === wall.day &&
    w.hour === wall.hour && w.minute === wall.minute;
}

/** The local calendar date at `instant` in `timeZone`, as YYYY-MM-DD. */
export function localDate(instant: number, timeZone: string): string {
  const w = wallTime(instant, timeZone);
  return `${w.year}-${pad(w.month)}-${pad(w.day)}`;
}

/** The first instant at or after `from` when the clock in `timeZone` shows hour:minute. */
export function nextLocalTime(from: number, timeZone: string, hour: number, minute = 0): number {
  const w = wallTime(from, timeZone);
  for (let addDays = 0; addDays < 3; addDays++) {
    // Date.UTC rolls the day over month and year ends for us.
    const d = new Date(Date.UTC(w.year, w.month - 1, w.day + addDays));
    const candidate = zonedTimeToUtc(
      { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour, minute },
      timeZone,
    );
    if (candidate >= from) return candidate;
  }
  throw new Error(`no ${hour}:${pad(minute)} in ${timeZone} after ${new Date(from).toISOString()}`);
}

/** A customer's time zone, or the fallback (SPEC D10). */
export function customerTimeZone(customerId: string): { timeZone: string; fallback: boolean } {
  const timeZone = CUSTOMER_TIME_ZONES[customerId];
  return timeZone ? { timeZone, fallback: false } : { timeZone: FALLBACK_TIME_ZONE, fallback: true };
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}
