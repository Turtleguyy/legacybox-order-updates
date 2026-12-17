import { describe, expect, it } from 'vitest';
import { customerTimeZone, localDate, nextLocalTime, wallTime, zonedTimeToUtc } from '../src/time.ts';
import { iso } from './helpers.ts';

const NY = 'America/New_York';
const CHI = 'America/Chicago';
const at = (s: string) => Date.parse(s);
const wall = (date: string, hour: number, minute = 0) => {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  return { year, month, day, hour, minute };
};

describe('zonedTimeToUtc', () => {
  it('8am New York is 13:00Z in December and 12:00Z in July', () => {
    expect(iso(zonedTimeToUtc(wall('2026-12-03', 8), NY))).toBe('2026-12-03T13:00:00.000Z');
    expect(iso(zonedTimeToUtc(wall('2026-07-03', 8), NY))).toBe('2026-07-03T12:00:00.000Z');
  });

  it('6pm Chicago in December is 00:00Z the next day', () => {
    expect(iso(zonedTimeToUtc(wall('2026-12-03', 18), CHI))).toBe('2026-12-04T00:00:00.000Z');
  });

  it('handles the March DST change (Sunday 2026-03-08)', () => {
    expect(iso(zonedTimeToUtc(wall('2026-03-07', 8), NY))).toBe('2026-03-07T13:00:00.000Z');
    expect(iso(zonedTimeToUtc(wall('2026-03-08', 8), NY))).toBe('2026-03-08T12:00:00.000Z');
    expect(iso(zonedTimeToUtc(wall('2026-03-07', 18), CHI))).toBe('2026-03-08T00:00:00.000Z');
    expect(iso(zonedTimeToUtc(wall('2026-03-08', 18), CHI))).toBe('2026-03-08T23:00:00.000Z');
  });

  it('handles the November DST change (Sunday 2026-11-01)', () => {
    expect(iso(zonedTimeToUtc(wall('2026-10-31', 8), NY))).toBe('2026-10-31T12:00:00.000Z');
    expect(iso(zonedTimeToUtc(wall('2026-11-01', 8), NY))).toBe('2026-11-01T13:00:00.000Z');
    expect(iso(zonedTimeToUtc(wall('2026-10-31', 18), CHI))).toBe('2026-10-31T23:00:00.000Z');
    expect(iso(zonedTimeToUtc(wall('2026-11-01', 18), CHI))).toBe('2026-11-02T00:00:00.000Z');
  });

  it('round-trips every hour of both DST days, apart from the skipped hour', () => {
    for (const date of ['2026-03-08', '2026-11-01']) {
      for (let hour = 0; hour < 24; hour++) {
        if (date === '2026-03-08' && hour === 2) continue;
        const back = wallTime(zonedTimeToUtc(wall(date, hour, 30), NY), NY);
        expect(`${localDate(zonedTimeToUtc(wall(date, hour, 30), NY), NY)} ${back.hour}:${back.minute}`)
          .toBe(`${date} ${hour}:30`);
      }
    }
  });

  it('moves a skipped wall time forward and picks the first of a repeated one', () => {
    expect(iso(zonedTimeToUtc(wall('2026-03-08', 2, 30), NY))).toBe('2026-03-08T07:30:00.000Z'); // 03:30 EDT
    expect(iso(zonedTimeToUtc(wall('2026-11-01', 1, 30), NY))).toBe('2026-11-01T05:30:00.000Z'); // 01:30 EDT
  });
});

describe('local dates and next local time', () => {
  it('the Wedding alert (04:12Z) is still the evening of Dec 2 in New York', () => {
    const t = at('2026-12-03T04:12:40Z');
    expect(localDate(t, NY)).toBe('2026-12-02');
    expect(wallTime(t, NY)).toMatchObject({ hour: 23, minute: 12 });
  });

  it('next 8am New York after the Wedding alert is 2026-12-03T13:00Z', () => {
    expect(iso(nextLocalTime(at('2026-12-03T04:12:40Z'), NY, 8))).toBe('2026-12-03T13:00:00.000Z');
  });

  it('next 8am after 21:31 New York is the following morning', () => {
    expect(iso(nextLocalTime(at('2026-12-05T02:31:09Z'), NY, 8))).toBe('2026-12-05T13:00:00.000Z');
  });

  it('returns the same instant when it is exactly the target time', () => {
    expect(iso(nextLocalTime(at('2026-12-04T00:00:00Z'), CHI, 18))).toBe('2026-12-04T00:00:00.000Z');
  });

  it('rolls over month and year ends', () => {
    expect(iso(nextLocalTime(at('2026-12-31T23:59:00Z'), NY, 8))).toBe('2027-01-01T13:00:00.000Z');
    expect(iso(nextLocalTime(at('2026-12-01T01:00:00Z'), CHI, 18))).toBe('2026-12-02T00:00:00.000Z');
  });
});

describe('customer time zones', () => {
  it('uses the assigned zones for cus_77 and cus_88', () => {
    expect(customerTimeZone('cus_77')).toEqual({ timeZone: NY, fallback: false });
    expect(customerTimeZone('cus_88')).toEqual({ timeZone: 'America/Los_Angeles', fallback: false });
  });

  it('falls back to Chicago, flagged, for an unknown customer', () => {
    expect(customerTimeZone('cus_999')).toEqual({ timeZone: CHI, fallback: true });
  });
});
