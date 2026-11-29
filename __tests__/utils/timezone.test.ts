import {
  zonedWallTimeToUtc, getTimezoneOffsetMinutes,
  zonedUtcToWallDate, wallDateToUtc, resolveAccountTimezone, wallSeedDate,
} from '@/utils/timezone';
import { buildIcs } from '@/utils/ics';
import { parseIcsItem } from '@/utils/caldav-parse';
import type { Attendee } from '../../src/types';

const meta = { calendarId: 'cal', accountId: 'acc', color: '#3b82f6' };

describe('zonedWallTimeToUtc (inverse of localStamp)', () => {
  it('resolves Europe/Berlin summer wall time (CEST, +02:00)', () => {
    expect(zonedWallTimeToUtc(2026, 8, 1, 15, 0, 0, 'Europe/Berlin').toISOString())
      .toBe('2026-08-01T13:00:00.000Z');
  });

  it('resolves Europe/Berlin winter wall time (CET, +01:00)', () => {
    expect(zonedWallTimeToUtc(2026, 1, 15, 12, 0, 0, 'Europe/Berlin').toISOString())
      .toBe('2026-01-15T11:00:00.000Z');
  });

  it('resolves America/Recife (no DST, -03:00)', () => {
    expect(zonedWallTimeToUtc(2026, 8, 1, 10, 0, 0, 'America/Recife').toISOString())
      .toBe('2026-08-01T13:00:00.000Z');
  });
});

describe('getTimezoneOffsetMinutes', () => {
  it('reports DST-aware offsets', () => {
    expect(getTimezoneOffsetMinutes('Europe/Berlin', new Date('2026-08-01T12:00:00Z'))).toBe(120);
    expect(getTimezoneOffsetMinutes('Europe/Berlin', new Date('2026-01-15T12:00:00Z'))).toBe(60);
    expect(getTimezoneOffsetMinutes('America/Recife', new Date('2026-08-01T12:00:00Z'))).toBe(-180);
  });
});

describe('wall-date conversions (form editing)', () => {
  it('zonedUtcToWallDate returns the zone wall time as a device-local Date', () => {
    // 13:00 UTC is 15:00 in Berlin (CEST) in August.
    const wall = zonedUtcToWallDate(new Date('2026-08-01T13:00:00Z'), 'Europe/Berlin');
    expect([wall.getHours(), wall.getMinutes()]).toEqual([15, 0]);
  });

  it('wallDateToUtc is the exact inverse of zonedUtcToWallDate', () => {
    const instant = new Date('2026-01-15T11:00:00Z');
    const wall = zonedUtcToWallDate(instant, 'America/New_York');
    expect(wallDateToUtc(wall, 'America/New_York').getTime()).toBe(instant.getTime());
  });

  it('keeps the same wall time when switching zones (form semantics)', () => {
    // User typed 14:30 while the event zone was Paris, then switched to Tokyo:
    // the wall time stays, only the instant moves.
    const wall = zonedUtcToWallDate(new Date('2026-08-01T12:30:00Z'), 'Europe/Paris');
    expect(wall.getHours()).toBe(14);
    expect(wall.getMinutes()).toBe(30);
    expect(wallDateToUtc(wall, 'Asia/Tokyo').toISOString()).toBe('2026-08-01T05:30:00.000Z');
  });
});

describe('resolveAccountTimezone', () => {
  it('prefers a valid account zone, then the device zone, then UTC', () => {
    expect(resolveAccountTimezone({ timezone: 'Asia/Tokyo' })).toBe('Asia/Tokyo');
    expect(resolveAccountTimezone({ timezone: 'Bogus/Zone' })).not.toBe('Bogus/Zone');
    expect(resolveAccountTimezone(null)).toBeTruthy();
  });
});

describe('read path: resolves the app\'s own VTIMEZONE-less events', () => {
  const legacyIcs = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Nextcloud Calendar Mobile//EN',
    'BEGIN:VEVENT',
    'UID:legacy-1', 'DTSTAMP:20260801T000000Z',
    'DTSTART;TZID=America/Recife:20260801T100000',
    'DTEND;TZID=America/Recife:20260801T110000',
    'SUMMARY:Legacy', 'ORGANIZER;CN=A:mailto:a@example.com',
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');

  it('resolves the TZID via Intl regardless of the device zone (10:00 Recife = 13:00 UTC)', () => {
    const [ev] = parseIcsItem({ ics: legacyIcs, href: '/legacy.ics' }, meta);
    expect(ev.dtstart.toISOString()).toBe('2026-08-01T13:00:00.000Z');
    expect(ev.dtend.toISOString()).toBe('2026-08-01T14:00:00.000Z');
  });
});

describe('round-trip: write then read', () => {
  const base = {
    uid: 'rt-1', summary: 'Standup', description: '', location: '',
    organizerEmail: 'a@example.com', organizerName: 'A', attendees: [] as Attendee[],
  };

  it('non-recurring event survives round-trip to the exact instant', () => {
    const dtstart = new Date('2026-08-01T13:00:00Z');
    const dtend = new Date('2026-08-01T14:00:00Z');
    const ics = buildIcs({ ...base, dtstart, dtend, timezone: 'America/Recife' });
    const [ev] = parseIcsItem({ ics, href: '/rt.ics' }, meta);
    expect(ev.dtstart.toISOString()).toBe(dtstart.toISOString());
    expect(ev.dtend.toISOString()).toBe(dtend.toISOString());
  });

  it('recurring event keeps wall-clock time across a DST transition', () => {
    const dtstart = new Date('2026-10-01T13:00:00Z');
    const dtend = new Date('2026-10-01T13:30:00Z');
    const ics = buildIcs({
      ...base, dtstart, dtend, timezone: 'Europe/Berlin', rrule: { freq: 'WEEKLY' },
    });
    const occ = parseIcsItem(
      { ics, href: '/rec.ics' }, meta,
      new Date('2026-09-15T00:00:00Z'), new Date('2026-11-15T00:00:00Z'),
    );
    const starts = occ.map((e) => e.dtstart.toISOString());
    expect(starts).toContain('2026-10-01T13:00:00.000Z');
    expect(starts).toContain('2026-10-29T14:00:00.000Z');
  });

  it('recurring event keeps wall-clock end times across a DST transition', () => {
    const dtstart = new Date('2026-10-01T13:00:00Z');
    const dtend = new Date('2026-10-01T13:30:00Z');
    const ics = buildIcs({
      ...base, dtstart, dtend, timezone: 'Europe/Berlin', rrule: { freq: 'WEEKLY' },
    });
    const occ = parseIcsItem(
      { ics, href: '/rec.ics' }, meta,
      new Date('2026-09-15T00:00:00Z'), new Date('2026-11-15T00:00:00Z'),
    );
    const byStart = new Map(occ.map((e) => [e.dtstart.toISOString(), e.dtend.toISOString()]));
    // Before the transition (CEST, +02:00): 15:00–15:30 wall = 13:00–13:30 UTC.
    expect(byStart.get('2026-10-01T13:00:00.000Z')).toBe('2026-10-01T13:30:00.000Z');
    // After the transition (CET, +01:00): 15:00–15:30 wall = 14:00–14:30 UTC.
    expect(byStart.get('2026-10-29T14:00:00.000Z')).toBe('2026-10-29T14:30:00.000Z');
  });

  it('expands a multi-day all-day series with a constant day span', () => {
    const ics = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//EN',
      'BEGIN:VEVENT',
      'UID:allday-multi', 'DTSTAMP:20260801T000000Z',
      'DTSTART;VALUE=DATE:20261001',
      'DTEND;VALUE=DATE:20261003',
      'RRULE:FREQ=WEEKLY;COUNT=3',
      'SUMMARY:Retreat',
      'END:VEVENT', 'END:VCALENDAR',
    ].join('\r\n');
    const occ = parseIcsItem(
      { ics, href: '/allday.ics' }, meta,
      new Date('2026-09-01T00:00:00Z'), new Date('2026-12-01T00:00:00Z'),
    );
    expect(occ).toHaveLength(3);
    const spans = occ.map((e) => e.dtend.getTime() - e.dtstart.getTime());
    expect(new Set(spans).size).toBe(1);
    for (let i = 1; i < occ.length; i++) {
      expect(occ[i].dtstart.getTime() - occ[i - 1].dtstart.getTime()).toBe(7 * 86_400_000);
    }
  });
});

describe('wallSeedDate (tapped-slot seeds)', () => {
  it('keeps the chosen calendar date for day-level taps across differing zones', () => {
    // Month-grid tap on July 1st: the digits ARE the chosen date — converting them
    // into another zone would shift the event to the adjacent day.
    const seed = new Date(2026, 6, 1, 0, 0, 0); // device-local midnight, July 1st
    const out = wallSeedDate(seed, 'America/New_York', true);
    expect([out.getFullYear(), out.getMonth(), out.getDate()]).toEqual([2026, 6, 1]);
    expect(out.getTime()).toBe(seed.getTime());
  });

  it('keeps the chosen instant for midnight timed-grid taps', () => {
    // Grid tap at 00:00 in the device zone (Europe/Paris summer = UTC+2): the instant
    // is 22:00Z the day before. Re-expressed in the event zone it must still be the
    // same instant — even though its wall digits are no longer midnight.
    const seed = new Date('2026-06-30T22:00:00Z'); // 2026-07-01T00:00 in Europe/Paris
    const out = wallSeedDate(seed, 'America/New_York', false);
    expect(wallDateToUtc(out, 'America/New_York').getTime()).toBe(seed.getTime());
    // 22:00Z is 18:00 in New York (EDT) — the digits moved off midnight, proving
    // the conversion ran rather than being mistaken for a day-level seed.
    expect(out.getHours()).toBe(18);
  });

  it('keeps the chosen instant when device and event zones coincide', () => {
    const seed = new Date('2026-08-01T09:30:00Z');
    const out = wallSeedDate(seed, 'Europe/Berlin', false);
    expect(wallDateToUtc(out, 'Europe/Berlin').getTime()).toBe(seed.getTime());
  });

  it('keeps digits untouched for all-day events regardless of zone', () => {
    const seed = new Date(2026, 6, 1, 0, 0, 0);
    const out = wallSeedDate(seed, 'Asia/Tokyo', true);
    expect(out.getTime()).toBe(seed.getTime());
  });
});
