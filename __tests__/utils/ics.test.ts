import { buildIcs, buildAllDayIcs, cloneEventIcs } from '@/utils/ics';
import { parseRrule } from '@/features/calendar/utils/parseRrule';
import { parseIcsObjects } from '@/utils/caldav-parse';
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

  it('writes GEO in all-day ICS too', () => {
    const allDay = buildAllDayIcs({ ...allDayBase, geo: { lat: 48.8566, lon: 2.3522 } });
    expect(allDay).toContain('GEO:48.8566;2.3522\r\n');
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
