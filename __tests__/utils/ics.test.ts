import { buildIcs, buildAllDayIcs, buildExceptionIcs, cloneEventIcs, setAttendeePartstat, shiftIcsDates, injectExdate, truncateRruleUntil, upsertOverride } from '@/utils/ics';
import { parseRrule } from '@/features/calendar/utils/parseRrule';
import { parseIcsObjects, extractExtraVeventLines } from '@/utils/caldav-parse';
import type { Attendee } from '../../src/types';

const base = {
  uid: 'test-uid-123',
  summary: 'Team Sync',
  description: 'Weekly sync',
  location: 'https://cloud.example.com/call/abc123',
  dtstart: new Date('2026-06-01T14:00:00Z'),
  dtend: new Date('2026-06-01T15:00:00Z'),
  organizerEmail: 'john@example.com',
  organizerName: 'John Doe',
  attendees: [] as Attendee[],
  timezone: 'UTC',
};

const allDayBase = {
  uid: 'allday-uid',
  summary: 'Holiday',
  description: '',
  location: '',
  dtstart: new Date(2026, 5, 15),
  dtend: new Date(2026, 5, 15),
  organizerEmail: 'john@example.com',
  organizerName: 'John Doe',
  attendees: [] as Attendee[],
};

describe('buildIcs', () => {
  it('produces valid VCALENDAR/VEVENT structure', () => {
    const ics = buildIcs(base);
    expect(ics).toContain('BEGIN:VCALENDAR\r\n');
    expect(ics).toContain('BEGIN:VEVENT\r\n');
    expect(ics).toContain('END:VEVENT\r\n');
    expect(ics).toContain('END:VCALENDAR\r\n');
  });

  it('writes non-recurring timed events with TZID, like recurring ones', () => {
    const ics = buildIcs({ ...base, timezone: 'Europe/Paris' });
    expect(ics).toContain('DTSTART;TZID=Europe/Paris:20260601T160000\r\n');
    expect(ics).toContain('DTEND;TZID=Europe/Paris:20260601T170000\r\n');
  });

  it('recurring events keep their anchor zone via TZID', () => {
    const ics = buildIcs({ ...base, timezone: 'Europe/Paris', rrule: { freq: 'WEEKLY' } });
    expect(ics).toContain('DTSTART;TZID=Europe/Paris:20260601T160000\r\n');
    expect(ics).toContain('DTEND;TZID=Europe/Paris:20260601T170000\r\n');
    expect(ics).toContain('RRULE:FREQ=WEEKLY\r\n');
  });

  it('encodes UID correctly', () => {
    expect(buildIcs(base)).toContain('UID:test-uid-123\r\n');
  });

  it('includes ORGANIZER with mailto once somebody is invited', () => {
    const ics = buildIcs({ ...base, attendees: [{ email: 'alice@example.com' }] });
    expect(ics).toContain('ORGANIZER;CN=John Doe:mailto:john@example.com\r\n');
  });

  it('omits ORGANIZER on a solo event so calendar co-editors keep write access', () => {
    expect(buildIcs(base)).not.toContain('ORGANIZER');
    expect(buildAllDayIcs(base)).not.toContain('ORGANIZER');
  });

  it('defaults SEQUENCE to 0 and carries the given one', () => {
    expect(buildIcs(base)).toContain('SEQUENCE:0\r\n');
    expect(buildIcs({ ...base, sequence: 3 })).toContain('SEQUENCE:3\r\n');
    expect(buildAllDayIcs({ ...base, sequence: 2 })).toContain('SEQUENCE:2\r\n');
  });

  it('includes ATTENDEE lines with RSVP=TRUE', () => {
    const ics = buildIcs({
      ...base,
      attendees: [{ email: 'alice@example.com', displayName: 'Alice' }],
    });
    expect(ics).toContain('RSVP=TRUE');
    expect(ics).toContain('mailto:alice@example.com');
    expect(ics).toContain('CN=Alice');
  });

  it('writes the invitation defaults for a freshly added attendee', () => {
    const ics = buildIcs({ ...base, attendees: [{ email: 'bob@example.com' }] });
    // Long lines are folded per RFC 5545 — unfold before comparing content.
    expect(ics.replace(/\r\n /g, '')).toContain(
      'ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;RSVP=TRUE;PARTSTAT=NEEDS-ACTION:mailto:bob@example.com\r\n',
    );
  });

  it('quotes param values that contain a comma, colon or semicolon', () => {
    const ics = buildIcs({
      ...base,
      organizerName: 'Doe, John',
      attendees: [{ email: 'a@example.com', displayName: 'Smith; Alice' }],
    });
    expect(ics).toContain('ORGANIZER;CN="Doe, John":mailto:john@example.com\r\n');
    expect(ics).toContain('CN="Smith; Alice":mailto:a@example.com\r\n');
  });

  it('escapes special chars in summary', () => {
    const ics = buildIcs({ ...base, summary: 'Sync, Team; All' });
    expect(ics).toContain('SUMMARY:Sync\\, Team\\; All\r\n');
  });

  it('folds lines longer than 75 bytes', () => {
    const longSummary = 'A'.repeat(100);
    const ics = buildIcs({ ...base, summary: longSummary });
    const lines = ics.split('\r\n');
    const summaryLine = lines.find((l) => l.startsWith('SUMMARY'));
    expect(summaryLine).toBeDefined();
    const summaryBytes = new TextEncoder().encode(summaryLine!).length;
    expect(summaryBytes).toBeLessThanOrEqual(75);
  });

  it('omits DESCRIPTION when empty', () => {
    const ics = buildIcs({ ...base, description: '' });
    expect(ics).not.toContain('DESCRIPTION');
  });

  it('omits LOCATION when empty', () => {
    const ics = buildIcs({ ...base, location: '' });
    expect(ics).not.toContain('LOCATION');
  });
});

describe('buildAllDayIcs', () => {
  it('uses DATE value type for DTSTART and exclusive DTEND (single day)', () => {
    const ics = buildAllDayIcs(allDayBase);
    expect(ics).toContain('DTSTART;VALUE=DATE:20260615\r\n');
    expect(ics).toContain('DTEND;VALUE=DATE:20260616\r\n');
  });

  it('writes exclusive DTEND one day after the inclusive end (multi-day)', () => {
    const ics = buildAllDayIcs({ ...allDayBase, dtend: new Date(2026, 5, 17) });
    expect(ics).toContain('DTSTART;VALUE=DATE:20260615\r\n');
    expect(ics).toContain('DTEND;VALUE=DATE:20260618\r\n');
  });

  it('rolls the exclusive DTEND across a year boundary (Dec 31 -> Jan 1)', () => {
    const ics = buildAllDayIcs({
      ...allDayBase,
      dtstart: new Date(2026, 11, 31),
      dtend: new Date(2026, 11, 31),
    });
    expect(ics).toContain('DTSTART;VALUE=DATE:20261231\r\n');
    expect(ics).toContain('DTEND;VALUE=DATE:20270101\r\n');
  });

  it('does not contain a TZID in DTSTART', () => {
    const ics = buildAllDayIcs(allDayBase);
    expect(ics).not.toContain('TZID');
  });

  it('writes UNTIL as a DATE so it matches the DATE-valued DTSTART', () => {
    const ics = buildAllDayIcs({
      ...allDayBase,
      rrule: { freq: 'WEEKLY', until: new Date(2026, 6, 20, 23, 59, 59) },
    });
    expect(ics).toContain('RRULE:FREQ=WEEKLY;UNTIL=20260720\r\n');
  });

  it('writes COUNT unchanged for all-day series', () => {
    const ics = buildAllDayIcs({ ...allDayBase, rrule: { freq: 'DAILY', count: 5 } });
    expect(ics).toContain('RRULE:FREQ=DAILY;COUNT=5\r\n');
  });
});

describe('recurrence end date round-trip', () => {
  function rruleOf(ics: string): string {
    return ics.split('\r\n').find((line) => line.startsWith('RRULE:'))!;
  }

  it('survives a write/read cycle unchanged for an all-day series', () => {
    const until = new Date(2026, 6, 20);
    const ics = buildAllDayIcs({ ...allDayBase, rrule: { freq: 'WEEKLY', until } });

    expect(parseRrule(rruleOf(ics))?.until).toEqual(until);
  });

  it('survives a write/read cycle unchanged for a timed series', () => {
    const until = new Date(2026, 6, 20, 23, 59, 59);
    const ics = buildIcs({ ...base, rrule: { freq: 'WEEKLY', until } });

    expect(parseRrule(rruleOf(ics))?.until).toEqual(until);
  });
});

describe('rruleLine end conditions', () => {
  it('writes COUNT for a bounded number of occurrences', () => {
    const ics = buildIcs({ ...base, rrule: { freq: 'WEEKLY', count: 10 } });
    expect(ics).toContain('RRULE:FREQ=WEEKLY;COUNT=10\r\n');
  });

  it('writes UNTIL as a UTC timestamp for timed events', () => {
    const ics = buildIcs({
      ...base,
      rrule: { freq: 'WEEKLY', until: new Date(Date.UTC(2026, 6, 20, 21, 59, 59)) },
    });
    expect(ics).toContain('RRULE:FREQ=WEEKLY;UNTIL=20260720T215959Z\r\n');
  });

  it('prefers COUNT over UNTIL when both are somehow set', () => {
    const ics = buildIcs({
      ...base,
      rrule: { freq: 'WEEKLY', count: 3, until: new Date(Date.UTC(2026, 6, 20)) },
    });
    expect(ics).toContain('RRULE:FREQ=WEEKLY;COUNT=3\r\n');
    expect(ics).not.toContain('UNTIL');
  });

  it('keeps BYDAY before the end condition', () => {
    const ics = buildIcs({ ...base, rrule: { freq: 'WEEKLY', byDay: ['MO', 'WE'], count: 4 } });
    expect(ics).toContain('RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4\r\n');
  });

  it('writes monthly positional BYDAY', () => {
    const ics = buildIcs({ ...base, rrule: { freq: 'MONTHLY', byDay: ['3SA'] } });
    expect(ics).toContain('RRULE:FREQ=MONTHLY;BYDAY=3SA\r\n');
  });

  it('writes yearly BYMONTH and positional BYDAY', () => {
    const ics = buildIcs({ ...base, rrule: { freq: 'YEARLY', byMonth: [7], byDay: ['3SA'] } });
    expect(ics).toContain('RRULE:FREQ=YEARLY;BYMONTH=7;BYDAY=3SA\r\n');
  });

  it('writes yearly BYWEEKNO and BYDAY', () => {
    const ics = buildIcs({ ...base, rrule: { freq: 'YEARLY', byWeekNo: [31], byDay: ['SU'] } });
    expect(ics).toContain('RRULE:FREQ=YEARLY;BYWEEKNO=31;BYDAY=SU\r\n');
  });
});

const VTIMEZONE_PARIS = [
  'BEGIN:VTIMEZONE',
  'TZID:Europe/Paris',
  'BEGIN:DAYLIGHT',
  'TZOFFSETFROM:+0100',
  'TZOFFSETTO:+0200',
  'TZNAME:CEST',
  'DTSTART:19700329T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
  'END:DAYLIGHT',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:+0200',
  'TZOFFSETTO:+0100',
  'TZNAME:CET',
  'DTSTART:19701025T030000',
  'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
  'END:STANDARD',
  'END:VTIMEZONE',
].join('\r\n');

describe('shiftIcsDates', () => {
  const serverIcs = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Nextcloud//EN',
    'BEGIN:VEVENT',
    'UID:evt-1',
    'DTSTAMP:20260101T090000Z',
    'SEQUENCE:2',
    'DTSTART;TZID=Europe/Paris:20260810T120000',
    'DTEND;TZID=Europe/Paris:20260810T130000',
    'SUMMARY:Jkjkjkjkjkj',
    'DESCRIPTION:Talk: https://cloud.example.com/call/atapii4b',
    'LOCATION:https://cloud.example.com/call/atapii4b',
    'X-NEXTCLOUD-TALK:atapii4b',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  it('moves DTSTART/DTEND and bumps SEQUENCE while keeping every other property', () => {
    const out = shiftIcsDates(
      serverIcs,
      new Date('2026-08-10T07:45:00Z'),
      new Date('2026-08-10T08:45:00Z'),
      'Europe/Paris',
      false,
      3,
    );

    expect(out).toContain('DTSTART;TZID=Europe/Paris:20260810T094500');
    expect(out).toContain('DTEND;TZID=Europe/Paris:20260810T104500');
    expect(out).toContain('SEQUENCE:3');
    expect(out).not.toContain('SEQUENCE:2');
    // Untouched properties survive the move — this is the drag-loses-data fix.
    expect(out).toContain('SUMMARY:Jkjkjkjkjkj');
    expect(out).toContain('DESCRIPTION:Talk: https://cloud.example.com/call/atapii4b');
    expect(out).toContain('LOCATION:https://cloud.example.com/call/atapii4b');
    expect(out).toContain('X-NEXTCLOUD-TALK:atapii4b');
    // Each date property replaced exactly once.
    expect(out.match(/DTSTART/g)).toHaveLength(1);
    expect(out.match(/DTEND/g)).toHaveLength(1);
  });

  it('writes all-day dates with an exclusive end', () => {
    const allDayServer = serverIcs
      .replace('DTSTART;TZID=Europe/Paris:20260810T120000', 'DTSTART;VALUE=DATE:20260810')
      .replace('DTEND;TZID=Europe/Paris:20260810T130000', 'DTEND;VALUE=DATE:20260811');

    const out = shiftIcsDates(
      allDayServer,
      new Date(2026, 7, 12),
      new Date(2026, 7, 12),
      'Europe/Paris',
      true,
      3,
    );

    expect(out).toContain('DTSTART;VALUE=DATE:20260812');
    expect(out).toContain('DTEND;VALUE=DATE:20260813');
    expect(out).toContain('LOCATION:https://cloud.example.com/call/atapii4b');
  });

  it('shifts the VEVENT, not the VTIMEZONE transition rules', () => {
    const withTz = serverIcs.replace('BEGIN:VEVENT', `${VTIMEZONE_PARIS}\r\nBEGIN:VEVENT`);

    const out = shiftIcsDates(
      withTz,
      new Date('2026-08-10T07:45:00Z'),
      new Date('2026-08-10T08:45:00Z'),
      'Europe/Paris',
      false,
      3,
    );

    expect(out).toContain('DTSTART;TZID=Europe/Paris:20260810T094500');
    expect(out).toContain('DTEND;TZID=Europe/Paris:20260810T104500');
    expect(out).toContain('DTSTART:19700329T020000');
    expect(out).toContain('DTSTART:19701025T030000');
    expect(out).not.toContain('20260810T120000');
  });
});

describe('injectExdate', () => {
  const master = `BEGIN:VEVENT\r
UID:weekly-1\r
DTSTART;TZID=Europe/Paris:20260805T140000\r
DTEND;TZID=Europe/Paris:20260805T150000\r
RRULE:FREQ=WEEKLY;BYDAY=WE\r
SUMMARY:Weekly 14h\r
END:VEVENT`;

  const override = `BEGIN:VEVENT\r
UID:weekly-1\r
RECURRENCE-ID;TZID=Europe/Paris:20260902T140000\r
DTSTART;TZID=Europe/Paris:20260902T160000\r
DTEND;TZID=Europe/Paris:20260902T170000\r
SUMMARY:Moved\r
END:VEVENT`;

  const wrap = (...bodies: string[]) =>
    `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${bodies.join('\r\n')}\r\nEND:VCALENDAR`;

  const slot = new Date('2026-08-26T12:00:00Z');

  it('writes the EXDATE on the master even when an override comes first', () => {
    const out = injectExdate(wrap(override, master), slot, 'Europe/Paris');
    const blocks = out.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) ?? [];

    expect(blocks).toHaveLength(2);
    expect(blocks[0]).not.toContain('EXDATE');
    expect(blocks[1]).toContain('EXDATE;TZID=Europe/Paris:20260826T140000');
  });

  it('writes a single EXDATE on the master when it comes first', () => {
    const out = injectExdate(wrap(master, override), slot, 'Europe/Paris');
    const blocks = out.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) ?? [];

    expect(blocks[0]).toContain('EXDATE;TZID=Europe/Paris:20260826T140000');
    expect(blocks[1]).not.toContain('EXDATE');
    expect(out.match(/EXDATE/g)).toHaveLength(1);
  });
});

describe('upsertOverride', () => {
  const master = `BEGIN:VEVENT\r
UID:weekly-1\r
DTSTART;TZID=Europe/Paris:20260805T140000\r
DTEND;TZID=Europe/Paris:20260805T150000\r
RRULE:FREQ=WEEKLY;BYDAY=WE\r
SUMMARY:Weekly 14h\r
END:VEVENT`;
  const wrap = (...bodies: string[]) =>
    `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${bodies.join('\r\n')}\r\nEND:VCALENDAR\r\n`;
  const override = (summary: string) => buildExceptionIcs({
    ...base,
    uid: 'weekly-1',
    summary,
    timezone: 'Europe/Paris',
    recurrenceId: new Date('2026-08-26T12:00:00Z'),
    dtstart: new Date('2026-08-26T14:00:00Z'),
    dtend: new Date('2026-08-26T15:00:00Z'),
  });
  const vevents = (ics: string) => ics.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) ?? [];

  // CalDAV keeps a series and its overrides in one resource: a second resource with the same UID
  // is refused (409 no-uid-conflict).
  it('adds the override to the master resource, without excluding the occurrence', () => {
    const out = upsertOverride(wrap(master), override('Moved'));

    expect(vevents(out)).toHaveLength(2);
    expect(vevents(out)[1]).toContain('RECURRENCE-ID;TZID=Europe/Paris:20260826T140000');
    expect(vevents(out)[1]).toContain('SUMMARY:Moved');
    expect(out).not.toContain('EXDATE');
    expect(out.match(/BEGIN:VCALENDAR/g)).toHaveLength(1);
    expect(out.trimEnd().endsWith('END:VCALENDAR')).toBe(true);
  });

  it('replaces an existing override of the same occurrence', () => {
    const out = upsertOverride(upsertOverride(wrap(master), override('First')), override('Second'));

    expect(vevents(out)).toHaveLength(2);
    expect(out).toContain('SUMMARY:Second');
    expect(out).not.toContain('SUMMARY:First');
  });
});

describe('buildExceptionIcs', () => {
  it('writes date values for an all-day occurrence, matching an all-day master', () => {
    const ics = buildExceptionIcs({
      ...base,
      timezone: 'Europe/Paris',
      allDay: true,
      recurrenceId: new Date(2026, 9, 9),
      dtstart: new Date(2026, 9, 9),
      dtend: new Date(2026, 9, 9),
    });

    expect(ics).toContain('RECURRENCE-ID;VALUE=DATE:20261009');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261009');
    expect(ics).toContain('DTEND;VALUE=DATE:20261010');
  });

  it('emits explicit STATUS/TRANSP, including RFC defaults, so an occurrence can override a non-default master', () => {
    const ics = buildExceptionIcs({
      ...base,
      timezone: 'Europe/Paris',
      recurrenceId: new Date(2026, 9, 9),
      status: 'confirmed',
      transp: 'opaque',
    });

    expect(ics).toContain('STATUS:CONFIRMED\r\n');
    expect(ics).toContain('TRANSP:OPAQUE\r\n');
  });

  it('emits non-default STATUS/TRANSP explicitly', () => {
    const ics = buildExceptionIcs({
      ...base,
      timezone: 'Europe/Paris',
      recurrenceId: new Date(2026, 9, 9),
      status: 'cancelled',
      transp: 'transparent',
    });

    expect(ics).toContain('STATUS:CANCELLED\r\n');
    expect(ics).toContain('TRANSP:TRANSPARENT\r\n');
  });

  it('omits STATUS/TRANSP when unset, keeping master inheritance', () => {
    const ics = buildExceptionIcs({
      ...base,
      timezone: 'Europe/Paris',
      recurrenceId: new Date(2026, 9, 9),
    });

    expect(ics).not.toContain('STATUS:');
    expect(ics).not.toContain('TRANSP:');
  });
});

describe('truncateRruleUntil', () => {
  it('caps the VEVENT RRULE, not the VTIMEZONE transition rules', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      VTIMEZONE_PARIS,
      'BEGIN:VEVENT',
      'UID:weekly-1',
      'DTSTART;TZID=Europe/Paris:20260805T140000',
      'DTEND;TZID=Europe/Paris:20260805T150000',
      'RRULE:FREQ=WEEKLY;BYDAY=WE;COUNT=10',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const out = truncateRruleUntil(ics, new Date('2026-08-25T21:59:59Z'));

    expect(out).toContain('RRULE:FREQ=WEEKLY;BYDAY=WE;UNTIL=20260825T215959Z');
    expect(out).toContain('RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU\r\n');
    expect(out).toContain('RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU\r\n');
    expect(out.match(/UNTIL=/g)).toHaveLength(1);
  });
});

describe('ATTENDEE parameter preservation', () => {
  const invitedIcs = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:inv-1',
    'DTSTAMP:20260601T090000Z',
    'DTSTART:20260605T140000Z',
    'DTEND:20260605T150000Z',
    'SUMMARY:Review',
    'ORGANIZER;CN=Boss:mailto:boss@example.com',
    'ATTENDEE;CUTYPE=RESOURCE;MEMBER="mailto:g1@x.com","mailto:g2@x.com";ROLE=OPT-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=FALSE;DELEGATED-TO="mailto:d@x.com";DELEGATED-FROM="mailto:f@x.com";SENT-BY="mailto:s@x.com";SCHEDULE-AGENT=CLIENT;X-CUSTOM=keepme;CN="Doe, Jane":mailto:jane@x.com',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const calMeta = { calendarId: 'c1', accountId: 'a1', color: '#000' };

  it('parses every scheduling parameter into the Attendee record', () => {
    const [event] = parseIcsObjects([{ ics: invitedIcs, href: '/cal/inv.ics' }], calMeta);
    const att = event.attendees[0];
    expect(att.email).toBe('jane@x.com');
    expect(att.displayName).toBe('Doe, Jane');
    expect(att.cutype).toBe('RESOURCE');
    expect(att.member).toEqual(['mailto:g1@x.com', 'mailto:g2@x.com']);
    expect(att.role).toBe('OPT-PARTICIPANT');
    expect(att.partstat).toBe('accepted');
    expect(att.rsvp).toBe(false);
    expect(att.delegatedTo).toEqual(['mailto:d@x.com']);
    expect(att.delegatedFrom).toEqual(['mailto:f@x.com']);
    expect(att.sentBy).toBe('mailto:s@x.com');
    expect(att.scheduleAgent).toBe('CLIENT');
    expect(att.extraParams).toEqual({ 'x-custom': 'keepme' });
  });

  it('re-emits the exact ATTENDEE line after a parse → build round-trip', () => {
    const [event] = parseIcsObjects([{ ics: invitedIcs, href: '/cal/inv.ics' }], calMeta);
    const ics = buildIcs({
      ...base,
      summary: 'Review',
      attendees: event.attendees,
      timezone: 'UTC',
    });
    // Long lines are folded per RFC 5545 — unfold before comparing content.
    expect(ics.replace(/\r\n /g, '')).toContain(
      'ATTENDEE;CUTYPE=RESOURCE;MEMBER="mailto:g1@x.com","mailto:g2@x.com";ROLE=OPT-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=FALSE;DELEGATED-TO="mailto:d@x.com";DELEGATED-FROM="mailto:f@x.com";SENT-BY="mailto:s@x.com";SCHEDULE-AGENT=CLIENT;X-CUSTOM=keepme;CN="Doe, Jane":mailto:jane@x.com\r\n',
    );
  });

  it('keeps PARTSTAT=ACCEPTED instead of resetting invitees to NEEDS-ACTION', () => {
    const serverIcs = invitedIcs.replace('X-CUSTOM=keepme;', '');
    const [event] = parseIcsObjects([{ ics: serverIcs, href: '/cal/inv.ics' }], calMeta);
    const ics = buildIcs({ ...base, attendees: event.attendees });
    expect(ics).toContain('PARTSTAT=ACCEPTED');
    expect(ics).not.toContain('PARTSTAT=NEEDS-ACTION');
  });

  it('emits a non-mailto cal-address verbatim instead of wrapping it in mailto:', () => {
    const ics = buildIcs({
      ...base,
      attendees: [{ email: 'urn:uuid:abc-123', partstat: 'needs-action' }],
    });
    expect(ics).toContain('PARTSTAT=NEEDS-ACTION:urn:uuid:abc-123\r\n');
    expect(ics).not.toContain('mailto:urn:uuid');
  });
});

describe('VALARM generation', () => {
  it('writes one VALARM block per alarm offset', () => {
    const ics = buildIcs({ ...base, alarms: [60, 0] });
    expect(ics.match(/BEGIN:VALARM/g)).toHaveLength(2);
    expect(ics).toContain('TRIGGER:-PT1H\r\n');
    expect(ics).toContain('TRIGGER:PT0S\r\n');
  });

  it('deduplicates and sorts offsets by lead time', () => {
    const ics = buildIcs({ ...base, alarms: [15, 60, 15] });
    expect(ics.match(/BEGIN:VALARM/g)).toHaveLength(2);
    expect(ics.indexOf('TRIGGER:-PT1H')).toBeLessThan(ics.indexOf('TRIGGER:-PT15M'));
  });

  it('writes the no-reminder marker for an explicit empty list', () => {
    const ics = buildIcs({ ...base, alarms: [] });
    expect(ics).toContain('X-NCM-ALARM-NONE:TRUE\r\n');
    expect(ics).not.toContain('VALARM');
  });

  it('writes no VALARM and no marker when alarms is undefined', () => {
    const ics = buildIcs(base);
    expect(ics).not.toContain('VALARM');
    expect(ics).not.toContain('X-NCM-ALARM-NONE');
  });

  it('round-trips multiple alarms through the CalDAV parser', () => {
    const ics = buildIcs({ ...base, alarms: [1440, 60, 0] });
    const [event] = parseIcsObjects(
      [{ ics, href: '/cal/a.ics' }],
      { calendarId: 'c1', accountId: 'a1', color: '#000' },
    );
    expect(event.alarms).toEqual([1440, 60, 0]);
  });

  it('round-trips the no-reminder marker as an explicit empty list', () => {
    const ics = buildIcs({ ...base, alarms: [] });
    const [event] = parseIcsObjects(
      [{ ics, href: '/cal/a.ics' }],
      { calendarId: 'c1', accountId: 'a1', color: '#000' },
    );
    expect(event.alarms).toEqual([]);
  });

  it('keeps the marker out of preserved extra lines on rewrite', () => {
    const ics = buildIcs({ ...base, alarms: [] });
    const extras = extractExtraVeventLines(ics);
    expect(extras.join('\n')).not.toContain('X-NCM-ALARM-NONE');
  });
});

describe('STATUS/TRANSP emission', () => {
  it('emits STATUS when set to a non-default value', () => {
    expect(buildIcs({ ...base, status: 'tentative' })).toContain('STATUS:TENTATIVE\r\n');
    expect(buildIcs({ ...base, status: 'cancelled' })).toContain('STATUS:CANCELLED\r\n');
    expect(buildAllDayIcs({ ...allDayBase, status: 'tentative' })).toContain('STATUS:TENTATIVE\r\n');
  });

  it('emits TRANSP only for transparent', () => {
    expect(buildIcs({ ...base, transp: 'transparent' })).toContain('TRANSP:TRANSPARENT\r\n');
    expect(buildAllDayIcs({ ...allDayBase, transp: 'transparent' })).toContain('TRANSP:TRANSPARENT\r\n');
    expect(buildIcs({ ...base, transp: 'opaque' })).not.toContain('TRANSP');
  });

  it('emits nothing for RFC defaults or unset fields', () => {
    for (const ics of [
      buildIcs(base),
      buildIcs({ ...base, status: 'confirmed', transp: 'opaque' }),
      buildAllDayIcs(allDayBase),
    ]) {
      expect(ics).not.toContain('STATUS');
      expect(ics).not.toContain('TRANSP');
    }
  });

  it('writes them on exception VEVENTs', () => {
    const ics = buildExceptionIcs({
      ...base,
      timezone: 'Europe/Paris',
      recurrenceId: new Date('2026-08-26T12:00:00Z'),
      status: 'cancelled',
      transp: 'transparent',
    });
    expect(ics).toContain('STATUS:CANCELLED\r\n');
    expect(ics).toContain('TRANSP:TRANSPARENT\r\n');
  });

  it('round-trips status/transp through the CalDAV parser', () => {
    const ics = buildIcs({ ...base, status: 'tentative', transp: 'transparent' });
    const [event] = parseIcsObjects(
      [{ ics, href: '/cal/a.ics' }],
      { calendarId: 'c1', accountId: 'a1', color: '#000' },
    );
    expect(event.status).toBe('tentative');
    expect(event.transp).toBe('transparent');
  });
});

describe('cloneEventIcs', () => {
  const now = new Date('2026-07-01T12:00:00Z');
  const CRLF = '\r\n';
  const stored = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//SabreDAV//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VTIMEZONE',
    'TZID:Europe/Paris',
    'BEGIN:STANDARD',
    'DTSTART:16011028T030000',
    'RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10',
    'TZOFFSETFROM:+0200',
    'TZOFFSETTO:+0100',
    'TZNAME:CET',
    'END:STANDARD',
    'END:VTIMEZONE',
    'BEGIN:VEVENT',
    'UID:orig-uid-1',
    'DTSTAMP:20260101T080000Z',
    'SEQUENCE:5',
    'DTSTART;TZID=Europe/Paris:20260610T140000',
    'DTEND;TZID=Europe/Paris:20260610T150000',
    'SUMMARY:Planning',
    'RRULE:FREQ=WEEKLY;BYDAY=WE',
    'EXDATE;TZID=Europe/Paris:20260624T140000',
    'RDATE;TZID=Europe/Paris:20260701T140000',
    'ORGANIZER;CN=Alice:mailto:alice@example.com',
    'ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=T',
    ' RUE;CN=Bob:mailto:bob@example.com',
    'X-CUSTOM-FIELD:keep-me',
    'BEGIN:VALARM',
    'TRIGGER:-PT15M',
    'ACTION:DISPLAY',
    'END:VALARM',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:orig-uid-1',
    'RECURRENCE-ID;TZID=Europe/Paris:20260617T140000',
    'DTSTAMP:20260101T080000Z',
    'SEQUENCE:2',
    'DTSTART;TZID=Europe/Paris:20260617T160000',
    'DTEND;TZID=Europe/Paris:20260617T170000',
    'SUMMARY:Planning (moved)',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join(CRLF);

  it('rewrites UID on master and override VEVENTs only', () => {
    const out = cloneEventIcs(stored, 'clone-uid-9', now);
    expect(out.match(/^UID:[^\r\n]*/gm)).toEqual(['UID:clone-uid-9', 'UID:clone-uid-9']);
    expect(out).not.toContain('orig-uid-1');
  });

  it('stamps DTSTAMP and resets SEQUENCE on every VEVENT', () => {
    const out = cloneEventIcs(stored, 'c', now);
    expect(out.match(/^DTSTAMP:20260701T120000Z$/gm)).toHaveLength(2);
    expect(out.match(/^SEQUENCE:0$/gm)).toHaveLength(2);
    expect(out).not.toContain('SEQUENCE:5');
    expect(out).not.toContain('SEQUENCE:2');
  });

  it('preserves recurrence, alarms, attendees params, VTIMEZONE and X-* byte-for-byte', () => {
    const out = cloneEventIcs(stored, 'c', now);
    for (const keep of [
      'RRULE:FREQ=WEEKLY;BYDAY=WE',
      'EXDATE;TZID=Europe/Paris:20260624T140000',
      'RDATE;TZID=Europe/Paris:20260701T140000',
      'RECURRENCE-ID;TZID=Europe/Paris:20260617T140000',
      'BEGIN:VTIMEZONE',
      'X-CUSTOM-FIELD:keep-me',
      'BEGIN:VALARM',
      'ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=T' + CRLF + ' RUE;CN=Bob:mailto:bob@example.com',
    ]) {
      expect(out).toContain(keep);
    }
  });

  it('rewrites a folded UID including its continuation lines', () => {
    const folded = stored.replace(
      'UID:orig-uid-1',
      'UID:a-very-long-uid-that-exceeds-seventy-five-characters-and-therefore-mu' + CRLF + ' st-be-folded-onto-a-second-line-orig-uid-1'
    );
    const out = cloneEventIcs(folded, 'clone-uid-9', now);
    expect(out).not.toContain('a-very-long-uid');
    expect(out).not.toContain('st-be-folded');
    expect(out.match(/^UID:[^\r\n]*/gm)).toEqual(['UID:clone-uid-9', 'UID:clone-uid-9']);
  });

  it('does not insert SEQUENCE when absent', () => {
    const noSeq = stored.replace(/^SEQUENCE:5\r\n/m, '').replace(/^SEQUENCE:2\r\n/m, '');
    const out = cloneEventIcs(noSeq, 'c', now);
    expect(out).not.toContain('SEQUENCE');
  });

  it('leaves non-VEVENT UIDs untouched', () => {
    const withTodo = stored.replace('END:VCALENDAR',
      'BEGIN:VTODO' + CRLF + 'UID:todo-uid-1' + CRLF + 'DTSTAMP:20260101T080000Z' + CRLF + 'END:VTODO' + CRLF + 'END:VCALENDAR');
    const out = cloneEventIcs(withTodo, 'clone-uid-9', now);
    expect(out).toContain('UID:todo-uid-1');
    // VTODO DTSTAMP must stay untouched too.
    expect(out).toContain('BEGIN:VTODO' + CRLF + 'UID:todo-uid-1' + CRLF + 'DTSTAMP:20260101T080000Z');
  });
});

describe('GEO emission', () => {
  it('writes GEO:lat;lon when geo is provided', () => {
    const ics = buildIcs({ ...base, geo: { lat: 48.8566, lon: 2.3522 } });
    expect(ics).toContain('GEO:48.8566;2.3522\r\n');
  });

  it('writes GEO in all-day and exception ICS too', () => {
    const allDay = buildAllDayIcs({ ...allDayBase, geo: { lat: 48.8566, lon: 2.3522 } });
    expect(allDay).toContain('GEO:48.8566;2.3522\r\n');
    const ex = buildExceptionIcs({
      ...base,
      geo: { lat: 48.8566, lon: 2.3522 },
      recurrenceId: new Date('2026-06-08T14:00:00Z'),
    });
    expect(ex).toContain('GEO:48.8566;2.3522\r\n');
  });

  it('round-trips GEO through the CalDAV parser', () => {
    const ics = buildIcs({ ...base, geo: { lat: 48.8566, lon: 2.3522 } });
    const [event] = parseIcsObjects(
      [{ ics, href: '/cal/g.ics' }],
      { calendarId: 'c1', accountId: 'a1', color: '#000' },
    );
    expect(event.geo).toEqual({ lat: 48.8566, lon: 2.3522 });
  });
});


function unfold(ics: string): string {
  return ics.replace(/\r\n[ \t]/g, '');
}

describe('line folding integrity', () => {
  it('does not corrupt multibyte characters straddling the fold boundary', () => {
    const summary = 'x'.repeat(66) + '🎉' + 'z'.repeat(40);
    const ics = buildIcs({ ...base, summary });
    expect(ics).not.toContain('\uFFFD');
    const [event] = parseIcsObjects(
      [{ ics, href: '/cal/e.ics' }],
      { calendarId: 'c1', accountId: 'a1', color: '#000' },
    );
    expect(event.summary).toBe(summary);
  });

  it('does not corrupt accented latin text across folds', () => {
    const summary = 'Réunion équipe — café croissant été àôù'.repeat(4);
    const ics = buildIcs({ ...base, summary });
    expect(ics).not.toContain('\uFFFD');
    const [event] = parseIcsObjects(
      [{ ics, href: '/cal/e.ics' }],
      { calendarId: 'c1', accountId: 'a1', color: '#000' },
    );
    expect(event.summary).toBe(summary);
  });

  it('still folds long lines at or below 75 octets', () => {
    const summary = 'x'.repeat(200);
    const ics = buildIcs({ ...base, summary });
    for (const line of ics.split('\r\n')) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    }
  });

  it('round-trips CJK text across folds', () => {
    const summary = ''.repeat(8);
    const ics = buildIcs({ ...base, summary });
    const [event] = parseIcsObjects(
      [{ ics, href: '/cal/e.ics' }],
      { calendarId: 'c1', accountId: 'a1', color: '#000' },
    );
    expect(event.summary).toBe(summary);
  });
});

describe('CR injection in TEXT values', () => {
  it('never emits a bare CR inside content', () => {
    const ics = buildIcs({ ...base, summary: 'line one\rline two\r\nline three' });
    const withoutCrlf = ics.replace(/\r\n/g, '');
    expect(withoutCrlf).not.toContain('\r');
  });

  it('normalizes CR and CRLF into escaped newlines semantically', () => {
    const ics = buildIcs({ ...base, summary: 'one\rtwo' });
    const [event] = parseIcsObjects(
      [{ ics, href: '/cal/e.ics' }],
      { calendarId: 'c1', accountId: 'a1', color: '#000' },
    );
    expect(event.summary).toBe('one\ntwo');
  });
});

describe('series surgery with ICS keywords inside user text', () => {
  const trickyDescription = 'notes END:VEVENT more text BEGIN:VEVENT UID:evil still user text';

  function buildSeriesIcs(): string {
    return buildIcs({
      ...base,
      description: trickyDescription,
      rrule: { freq: 'WEEKLY' },
    });
  }

  it('shiftIcsDates keeps exactly one well-formed master block', () => {
    const master = buildSeriesIcs();
    const shifted = shiftIcsDates(
      master,
      new Date('2026-06-02T14:00:00Z'),
      new Date('2026-06-02T15:00:00Z'),
      'UTC',
      false,
      1,
    );
    const flat = unfold(shifted);
    expect((flat.match(/^BEGIN:VEVENT/gm) ?? []).length).toBe(1);
    expect((flat.match(/^END:VEVENT/gm) ?? []).length).toBe(1);
    expect(flat).toContain('END:VEVENT more text');
    const events = parseIcsObjects(
      [{ ics: shifted, href: '/cal/e.ics' }],
      { calendarId: 'c1', accountId: 'a1', color: '#000' },
      new Date('2026-06-01T00:00:00Z'),
      new Date('2026-07-01T00:00:00Z'),
    );
    expect(events.length).toBeGreaterThan(0);
    expect(events[0].description).toBe(trickyDescription);
  });

  it('injectExdate does not truncate the master block at keyword text', () => {
    const master = buildSeriesIcs();
    const out = injectExdate(master, new Date('2026-06-08T14:00:00Z'), 'UTC');
    const flat = unfold(out);
    expect((flat.match(/^BEGIN:VEVENT/gm) ?? []).length).toBe(1);
    expect(flat).toContain('EXDATE');
    expect(flat).toContain('RRULE:FREQ=WEEKLY');
    expect(flat).toContain('END:VEVENT more text');
    const events = parseIcsObjects(
      [{ ics: out, href: '/cal/e.ics' }],
      { calendarId: 'c1', accountId: 'a1', color: '#000' },
      new Date('2026-06-01T00:00:00Z'),
      new Date('2026-07-01T00:00:00Z'),
    );
    expect(events.length).toBeGreaterThan(0);
    expect(events[0].description).toBe(trickyDescription);
    const starts = events.map((e) => e.dtstart.getTime());
    expect(starts).not.toContain(new Date('2026-06-08T14:00:00Z').getTime());
    expect(starts).toContain(new Date('2026-06-15T14:00:00Z').getTime());
  });

  it('cloneEventIcs preserves structure with keyword-laden descriptions', () => {
    const master = buildSeriesIcs();
    const cloned = cloneEventIcs(master, 'new-uid-456');
    const flat = unfold(cloned);
    expect((flat.match(/^BEGIN:VEVENT/gm) ?? []).length).toBe(1);
    expect((flat.match(/^END:VEVENT/gm) ?? []).length).toBe(1);
    expect(flat).toContain('UID:new-uid-456');
    expect(flat).toContain('END:VEVENT more text');
    const events = parseIcsObjects(
      [{ ics: cloned, href: '/cal/e.ics' }],
      { calendarId: 'c1', accountId: 'a1', color: '#000' },
      new Date('2026-06-01T00:00:00Z'),
      new Date('2026-07-01T00:00:00Z'),
    );
    expect(events.length).toBeGreaterThan(0);
    expect(events[0].description).toBe(trickyDescription);
  });

  it('upsertOverride does not drop content when the master carries keyword text', () => {
    const master = buildSeriesIcs();
    const override = buildExceptionIcs({
      ...base,
      description: 'override text',
      recurrenceId: new Date('2026-06-08T14:00:00Z'),
    });
    const merged = upsertOverride(master, override);
    const flat = unfold(merged);
    expect(flat).toContain('END:VEVENT more text');
    expect(flat).toContain('RECURRENCE-ID');
    expect((flat.match(/^BEGIN:VEVENT/gm) ?? []).length).toBe(2);
    expect((flat.match(/^END:VEVENT/gm) ?? []).length).toBe(2);
    const events = parseIcsObjects(
      [{ ics: merged, href: '/cal/e.ics' }],
      { calendarId: 'c1', accountId: 'a1', color: '#000' },
      new Date('2026-06-01T00:00:00Z'),
      new Date('2026-07-01T00:00:00Z'),
    );
    expect(events.length).toBeGreaterThan(0);
    const masters = events.filter((e) => e.description === trickyDescription);
    expect(masters.length).toBeGreaterThan(0);
  });

  it('truncateRruleUntil still finds the RRULE when description carries keywords', () => {
    const master = buildSeriesIcs();
    const out = truncateRruleUntil(master, new Date(Date.UTC(2026, 5, 20)));
    const flat = unfold(out);
    expect(flat).toMatch(/RRULE:FREQ=WEEKLY;UNTIL=20260620T000000Z/);
    expect((flat.match(/^BEGIN:VEVENT/gm) ?? []).length).toBe(1);
  });
});

describe('parameter value injection', () => {
  it('does not let a displayName inject extra ATTENDEE parameters', () => {
    const ics = buildIcs({
      ...base,
      attendees: [{ email: 'mallory@example.com', displayName: 'Evil";ROLE=CHAIR;X-HACK="yes' }],
    });
    const flat = unfold(ics);
    const [event] = parseIcsObjects(
      [{ ics, href: '/cal/e.ics' }],
      { calendarId: 'c1', accountId: 'a1', color: '#000' },
    );
    const att = event.attendees?.find((a) => a.email.includes('mallory'));
    expect(att).toBeDefined();
    expect(att?.role ?? '').not.toBe('CHAIR');
    expect(att?.displayName ?? '').not.toContain('"');
  });

  it('keeps commas and semicolons inside quoted CN params intact', () => {
    const ics = buildIcs({
      ...base,
      attendees: [{ email: 'a@example.com', displayName: 'Doe, John; Senior' }],
    });
    const [event] = parseIcsObjects(
      [{ ics, href: '/cal/e.ics' }],
      { calendarId: 'c1', accountId: 'a1', color: '#000' },
    );
    const att = event.attendees?.find((a) => a.email.includes('a@example.com'));
    expect(att?.displayName).toBe('Doe, John; Senior');
  });
});

describe('setAttendeePartstat', () => {
  const invitation = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'UID:standup',
    'ORGANIZER;CN=Bob:mailto:bob@example.org',
    'ATTENDEE;CN=Bob;PARTSTAT=ACCEPTED:mailto:bob@example.org',
    'ATTENDEE;CN="Alice; Ops";ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:Alice@Example.org',
    'BEGIN:VALARM',
    'ACTION:EMAIL',
    'ATTENDEE:mailto:alice@example.org',
    'END:VALARM',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:standup',
    'RECURRENCE-ID:20261207T090000Z',
    'ATTENDEE:mailto:alice@example.org',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');

  it('sets the PARTSTAT of the own attendee in every component and nothing else', () => {
    const lines = setAttendeePartstat(invitation, 'alice@example.org', 'ACCEPTED').replace(/\r\n[ \t]/g, '').split('\r\n');
    expect(lines).toContain('ATTENDEE;CN="Alice; Ops";ROLE=REQ-PARTICIPANT;RSVP=TRUE;PARTSTAT=ACCEPTED:mailto:Alice@Example.org');
    expect(lines).toContain('ATTENDEE;PARTSTAT=ACCEPTED:mailto:alice@example.org');
    expect(lines).toContain('ATTENDEE;CN=Bob;PARTSTAT=ACCEPTED:mailto:bob@example.org');
    expect(lines.slice(lines.indexOf('BEGIN:VALARM'), lines.indexOf('END:VALARM'))).toContain('ATTENDEE:mailto:alice@example.org');
    expect(lines[lines.length - 1]).toBe('');
  });

  it('replaces a declined answer with another one', () => {
    const declined = setAttendeePartstat(invitation, 'alice@example.org', 'DECLINED');
    const tentative = setAttendeePartstat(declined, 'alice@example.org', 'TENTATIVE');
    expect(tentative).not.toContain('DECLINED');
    expect(tentative.match(/PARTSTAT=TENTATIVE/g)).toHaveLength(2);
  });

  it('unfolds the attendee line and folds it again at 75 octets', () => {
    const folded = [
      'BEGIN:VEVENT',
      'ATTENDEE;CN=Alice Wonderland from the Operations Team;ROLE=REQ-PARTICIPANT;PA',
      ' RTSTAT=NEEDS-ACTION:mailto:alice@example.org',
      'DESCRIPTION:A description the server folded',
      ' on its own',
      'END:VEVENT',
    ].join('\r\n');
    const result = setAttendeePartstat(folded, 'alice@example.org', 'ACCEPTED');
    const unfolded = result.replace(/\r\n[ \t]/g, '');
    expect(unfolded).toContain(
      'ATTENDEE;CN=Alice Wonderland from the Operations Team;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED:mailto:alice@example.org',
    );
    expect(result.split('\r\n').every((line) => new TextEncoder().encode(line).length <= 75)).toBe(true);
    expect(result).toContain('DESCRIPTION:A description the server folded\r\n on its own');
  });
});
