import { parseIcsObjects, parseIcsObjectsAsync, extractDtstartDtend, extractExtraVeventLines, dropLocationBoundLines, base64Fingerprint } from '@/utils/caldav-parse';
import { buildAllDayIcs, buildIcs } from '@/utils/ics';

const sampleIcs = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:event-abc-123
SUMMARY:Team Meeting
DTSTART:20260601T140000Z
DTEND:20260601T150000Z
DESCRIPTION:Weekly sync
LOCATION:https://cloud.example.com/call/tok1
ORGANIZER;CN=John Doe:mailto:john@example.com
ATTENDEE;CN=Alice;RSVP=TRUE:mailto:alice@example.com
END:VEVENT
END:VCALENDAR`;

const allDayIcs = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:allday-123
SUMMARY:Holiday
DTSTART;VALUE=DATE:20260615
DTEND;VALUE=DATE:20260616
END:VEVENT
END:VCALENDAR`;

const multiDayAllDayIcs = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:multiday-1
SUMMARY:Trip
DTSTART;VALUE=DATE:20260615
DTEND;VALUE=DATE:20260618
END:VEVENT
END:VCALENDAR`;

const recurringIcs = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:recurring-123
SUMMARY:Daily Standup
DTSTART:20260601T090000Z
DTEND:20260601T091500Z
RRULE:FREQ=DAILY
END:VEVENT
END:VCALENDAR`;

describe('parseIcsObjects', () => {
  const calMeta = { calendarId: 'cal-1', accountId: 'acc-1', color: '#0082c9' };

  it('parses basic event fields', () => {
    const events = parseIcsObjects([{ ics: sampleIcs, href: '/cal/event.ics' }], calMeta);
    expect(events).toHaveLength(1);
    const e = events[0];
    expect(e.isTask).toBeFalsy();
    expect(e.uid).toBe('event-abc-123');
    expect(e.summary).toBe('Team Meeting');
    expect(e.description).toBe('Weekly sync');
    expect(e.location).toBe('https://cloud.example.com/call/tok1');
    expect(e.allDay).toBe(false);
    expect(e.isRecurring).toBe(false);
  });

  it('parses dtstart and dtend as Date objects', () => {
    const [event] = parseIcsObjects([{ ics: sampleIcs, href: '/cal/event.ics' }], calMeta);
    expect(event.dtstart).toBeInstanceOf(Date);
    expect(event.dtstart.toISOString()).toBe('2026-06-01T14:00:00.000Z');
    expect(event.dtend.toISOString()).toBe('2026-06-01T15:00:00.000Z');
  });

  it('parses attendees', () => {
    const [event] = parseIcsObjects([{ ics: sampleIcs, href: '/cal/event.ics' }], calMeta);
    expect(event.attendees).toHaveLength(1);
    expect(event.attendees[0].email).toBe('alice@example.com');
    expect(event.attendees[0].displayName).toBe('Alice');
  });

  it('extracts Talk URL from location matching /call/ pattern', () => {
    const [event] = parseIcsObjects([{ ics: sampleIcs, href: '/cal/event.ics' }], calMeta);
    expect(event.talkUrl).toBe('https://cloud.example.com/call/tok1');
  });

  it('does not set talkUrl for non-Talk locations', () => {
    const ics = sampleIcs.replace('LOCATION:https://cloud.example.com/call/tok1', 'LOCATION:Conference Room A');
    const [event] = parseIcsObjects([{ ics, href: '/cal/event.ics' }], calMeta);
    expect(event.talkUrl).toBeUndefined();
  });

  it('marks all-day events correctly', () => {
    const [event] = parseIcsObjects([{ ics: allDayIcs, href: '/cal/allday.ics' }], calMeta);
    expect(event.allDay).toBe(true);
  });

  it('parses a multi-day all-day event with an inclusive end', () => {
    const [event] = parseIcsObjects([{ ics: multiDayAllDayIcs, href: '/cal/m.ics' }], calMeta);
    expect(event.allDay).toBe(true);
    expect(event.dtstart.getFullYear()).toBe(2026);
    expect(event.dtstart.getMonth()).toBe(5);
    expect(event.dtstart.getDate()).toBe(15);
    expect(event.dtend.getDate()).toBe(17);
  });

  it('round-trips buildAllDayIcs -> parse preserving inclusive start and end', () => {
    const ics = buildAllDayIcs({
      uid: 'rt-1', summary: 'Trip', description: '', location: '',
      dtstart: new Date(2026, 5, 15),
      dtend: new Date(2026, 5, 17),
      organizerEmail: 'j@e.com', organizerName: 'J', attendees: [],
    });
    const [event] = parseIcsObjects([{ ics, href: '/cal/rt.ics' }], calMeta);
    expect(event.dtstart.getDate()).toBe(15);
    expect(event.dtend.getDate()).toBe(17);
  });

  it('marks recurring events correctly', () => {
    const [event] = parseIcsObjects([{ ics: recurringIcs, href: '/cal/recurring.ics' }], calMeta);
    expect(event.isRecurring).toBe(true);
  });

  it('assigns calendarId, accountId, and color', () => {
    const [event] = parseIcsObjects([{ ics: sampleIcs, href: '/cal/event.ics' }], calMeta);
    expect(event.calendarId).toBe('cal-1');
    expect(event.accountId).toBe('acc-1');
    expect(event.color).toBe('#0082c9');
  });

  it('handles multiple ICS strings', () => {
    const events = parseIcsObjects([{ ics: sampleIcs, href: '/cal/s.ics' }, { ics: allDayIcs, href: '/cal/a.ics' }], calMeta);
    expect(events).toHaveLength(2);
  });

  it('recovers events from a feed with broken (unfolded) multi-line DESCRIPTION', () => {
    const brokenIcs = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:broken-fold-1
SUMMARY:Soirée théâtre
DTSTART:20260601T180000Z
DTEND:20260601T200000Z
DESCRIPTION:<p>Programme du soir</p>
Que n'ai-je donc tant vécu que pour cette infamie !</p>
<a href="https://example.com/info">Détails</a>
LOCATION:Toulouse
END:VEVENT
END:VCALENDAR`;
    const events = parseIcsObjects([{ ics: brokenIcs, href: '/cal/broken.ics' }], calMeta);
    expect(events).toHaveLength(1);
    expect(events[0].uid).toBe('broken-fold-1');
    expect(events[0].summary).toBe('Soirée théâtre');
    expect(events[0].location).toBe('Toulouse');
  });
});

describe('recurring expansion — old series', () => {
  const calMeta = { calendarId: 'cal-1', accountId: 'acc-1', color: '#0082c9' };
  const oldDailyIcs = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:old-daily
SUMMARY:Ancient Standup
DTSTART:20200101T090000Z
DTEND:20200101T091500Z
RRULE:FREQ=DAILY
END:VEVENT
END:VCALENDAR`;

  it('emits in-window occurrences for a series that started years earlier', () => {
    const rangeStart = new Date('2026-06-01T00:00:00Z');
    const rangeEnd = new Date('2026-07-01T00:00:00Z');
    const events = parseIcsObjects(
      [{ ics: oldDailyIcs, href: '/cal/old.ics' }],
      calMeta,
      rangeStart,
      rangeEnd,
    );
    expect(events.length).toBe(30);
    expect(events.every((e) => e.dtstart >= rangeStart && e.dtstart < rangeEnd)).toBe(true);
  });
});

describe('orphan RECURRENCE-ID overrides', () => {
  const calMeta = { calendarId: 'cal-1', accountId: 'acc-1', color: '#0082c9' };
  const rangeStart = new Date('2026-07-27T00:00:00Z');
  const rangeEnd = new Date('2026-08-24T00:00:00Z');

  const orphanOnly = [
    'BEGIN:VCALENDAR', 'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:series-x',
    'SUMMARY:Moved occurrence',
    'RECURRENCE-ID:20260729T133000Z',
    'DTSTART:20260805T150000Z',
    'DTEND:20260805T154500Z',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  it('emits an override-only object instead of dropping it silently', () => {
    const events = parseIcsObjects([{ ics: orphanOnly, href: '/cal/x.ics' }], calMeta, rangeStart, rangeEnd);

    expect(events.length).toBe(1);
    expect(events[0].summary).toBe('Moved occurrence');
    expect(events[0].uid).toBe('series-x_occ_1785331800');
    expect(events[0].recurrenceId?.toISOString()).toBe('2026-07-29T13:30:00.000Z');
    expect(events[0].dtstart.toISOString()).toBe('2026-08-05T15:00:00.000Z');
    expect(events[0].dtend.toISOString()).toBe('2026-08-05T15:45:00.000Z');
  });

  it('drops a recovered occurrence outside the requested range', () => {
    const events = parseIcsObjects(
      [{ ics: orphanOnly, href: '/cal/x.ics' }],
      calMeta,
      new Date('2027-01-01T00:00:00Z'),
      new Date('2027-02-01T00:00:00Z'),
    );

    expect(events.length).toBe(0);
  });

  it('resolves an explicit end time zone independently from the start', () => {
    const zonedOrphan = [
      'BEGIN:VCALENDAR', 'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:series-x',
      'SUMMARY:Moved occurrence',
      'RECURRENCE-ID:20260729T133000Z',
      'DTSTART;TZID=America/New_York:20260805T140000',
      'DTEND;TZID=America/Los_Angeles:20260805T170000',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const events = parseIcsObjects([{ ics: zonedOrphan, href: '/cal/x.ics' }], calMeta, rangeStart, rangeEnd);

    expect(events[0].dtstart.toISOString()).toBe('2026-08-05T18:00:00.000Z');
    expect(events[0].dtend.toISOString()).toBe('2026-08-06T00:00:00.000Z');
  });

  it('keeps an explicit UTC end instead of reading it in the start time zone', () => {
    const utcEndOrphan = [
      'BEGIN:VCALENDAR', 'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:series-x',
      'SUMMARY:Moved occurrence',
      'RECURRENCE-ID:20260729T133000Z',
      'DTSTART;TZID=America/New_York:20260805T140000',
      'DTEND:20260805T190000Z',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const events = parseIcsObjects([{ ics: utcEndOrphan, href: '/cal/x.ics' }], calMeta, rangeStart, rangeEnd);

    expect(events[0].dtend.toISOString()).toBe('2026-08-05T19:00:00.000Z');
  });

  it('does not duplicate an override whose master is in the same object', () => {
    const masterAndOverride = [
      'BEGIN:VCALENDAR', 'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:series-x',
      'SUMMARY:Series',
      'DTSTART:20260729T133000Z',
      'DTEND:20260729T140000Z',
      'RRULE:FREQ=WEEKLY;COUNT=2',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:series-x',
      'SUMMARY:Moved occurrence',
      'RECURRENCE-ID:20260729T133000Z',
      'DTSTART:20260805T150000Z',
      'DTEND:20260805T154500Z',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const events = parseIcsObjects([{ ics: masterAndOverride, href: '/cal/x.ics' }], calMeta, rangeStart, rangeEnd);

    expect(events.filter((event) => event.uid === 'series-x_occ_1785331800').length).toBe(1);
  });
});

describe('recurring expansion — end in another time zone', () => {
  const calMeta = { calendarId: 'cal-1', accountId: 'acc-1', color: '#0082c9' };

  const flightSeries = (extra: string[] = []) => [
    'BEGIN:VCALENDAR', 'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:flight',
    'SUMMARY:Paris to New York',
    'DTSTART;TZID=Europe/Paris:20260710T100000',
    'DTEND;TZID=America/New_York:20260710T123000',
    'RRULE:FREQ=WEEKLY;COUNT=2',
    'END:VEVENT',
    ...extra,
    'END:VCALENDAR',
  ].join('\r\n');

  const boundsOf = (ics: string, start = '2026-07-01T00:00:00Z') =>
    parseIcsObjects([{ ics, href: '/cal/flight.ics' }], calMeta, new Date(start), new Date('2026-08-01T00:00:00Z'))
      .map((event) => [event.dtstart.toISOString(), event.dtend.toISOString()])
      .sort();

  it('keeps the real duration of every occurrence', () => {
    expect(boundsOf(flightSeries())).toEqual([
      ['2026-07-10T08:00:00.000Z', '2026-07-10T16:30:00.000Z'],
      ['2026-07-17T08:00:00.000Z', '2026-07-17T16:30:00.000Z'],
    ]);
  });

  it('keeps an occurrence still running when the range starts', () => {
    expect(boundsOf(flightSeries(), '2026-07-17T15:00:00Z')).toEqual([
      ['2026-07-17T08:00:00.000Z', '2026-07-17T16:30:00.000Z'],
    ]);
  });

  it('reads the end of a moved occurrence in its own time zone', () => {
    const moved = [
      'BEGIN:VEVENT',
      'UID:flight',
      'SUMMARY:Paris to New York',
      'RECURRENCE-ID;TZID=Europe/Paris:20260717T100000',
      'DTSTART;TZID=Europe/Paris:20260718T100000',
      'DTEND;TZID=America/New_York:20260718T130000',
      'END:VEVENT',
    ];
    expect(boundsOf(flightSeries(moved))).toEqual([
      ['2026-07-10T08:00:00.000Z', '2026-07-10T16:30:00.000Z'],
      ['2026-07-18T08:00:00.000Z', '2026-07-18T17:00:00.000Z'],
    ]);
  });
});

describe('recurring expansion — moved occurrences (RECURRENCE-ID overrides)', () => {
  const calMeta = { calendarId: 'cal-1', accountId: 'acc-1', color: '#0082c9' };
  const rangeStart = new Date('2026-07-27T00:00:00Z');
  const rangeEnd = new Date('2026-08-24T00:00:00Z');

  const series = (exception: string[]) =>
    [
      'BEGIN:VCALENDAR', 'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:moved-1',
      'SUMMARY:Busy',
      'DTSTART:20260729T133000Z',
      'DTEND:20260729T140000Z',
      'RRULE:FREQ=WEEKLY;COUNT=4',
      'END:VEVENT',
      ...exception,
      'END:VCALENDAR',
    ].join('\r\n');

  const expand = (ics: string) =>
    parseIcsObjects([{ ics, href: '/cal/moved.ics' }], calMeta, rangeStart, rangeEnd);

  it('takes the start from the exception DTSTART, not from RECURRENCE-ID', () => {
    const events = expand(
      series([
        'BEGIN:VEVENT', 'UID:moved-1', 'SUMMARY:Busy',
        'RECURRENCE-ID:20260729T133000Z',
        'DTSTART:20260805T150000Z',
        'DTEND:20260805T154500Z',
        'END:VEVENT',
      ]),
    );

    const moved = events.find((e) => e.dtend.toISOString() === '2026-08-05T15:45:00.000Z')!;
    expect(moved).toBeDefined();
    expect(moved.dtstart.toISOString()).toBe('2026-08-05T15:00:00.000Z');
    expect(moved.dtend.getTime() - moved.dtstart.getTime()).toBe(45 * 60_000);
  });

  it('never yields an occurrence that ends before it starts', () => {
    const events = expand(
      series([
        'BEGIN:VEVENT', 'UID:moved-1', 'SUMMARY:Busy',
        'RECURRENCE-ID:20260805T133000Z',
        'DTSTART:20260805T120000Z',
        'DTEND:20260805T121500Z',
        'END:VEVENT',
      ]),
    );

    expect(events.every((e) => e.dtend.getTime() > e.dtstart.getTime())).toBe(true);
  });

  it('keeps the original slot as recurrenceId so edits target the right instance', () => {
    const events = expand(
      series([
        'BEGIN:VEVENT', 'UID:moved-1', 'SUMMARY:Busy',
        'RECURRENCE-ID:20260729T133000Z',
        'DTSTART:20260805T150000Z',
        'DTEND:20260805T154500Z',
        'END:VEVENT',
      ]),
    );

    const moved = events.find((e) => e.dtstart.toISOString() === '2026-08-05T15:00:00.000Z')!;
    expect(moved.recurrenceId?.toISOString()).toBe('2026-07-29T13:30:00.000Z');

    const untouched = events.find((e) => e.dtstart.toISOString() === '2026-08-12T13:30:00.000Z')!;
    expect(untouched.recurrenceId?.toISOString()).toBe('2026-08-12T13:30:00.000Z');
  });

  it('keeps expanding the rest of the series when one occurrence moves past the window', () => {
    const events = expand(
      series([
        'BEGIN:VEVENT', 'UID:moved-1', 'SUMMARY:Busy',
        'RECURRENCE-ID:20260729T133000Z',
        'DTSTART:20270729T133000Z',
        'DTEND:20270729T140000Z',
        'END:VEVENT',
      ]),
    );

    expect(events.map((e) => e.dtstart.toISOString())).toEqual([
      '2026-08-05T13:30:00.000Z',
      '2026-08-12T13:30:00.000Z',
      '2026-08-19T13:30:00.000Z',
    ]);
  });

  it('takes summary, location and attendees from the exception that carries them', () => {
    const events = expand(
      series([
        'BEGIN:VEVENT', 'UID:moved-1',
        'RECURRENCE-ID:20260805T133000Z',
        'SUMMARY:Rescheduled review',
        'LOCATION:https://cloud.example.com/call/tok9',
        'ATTENDEE;CN=Alice:mailto:alice@example.com',
        'DTSTART:20260805T150000Z',
        'DTEND:20260805T154500Z',
        'END:VEVENT',
      ]),
    );

    const moved = events.find((e) => e.dtstart.toISOString() === '2026-08-05T15:00:00.000Z')!;
    expect(moved.summary).toBe('Rescheduled review');
    expect(moved.location).toBe('https://cloud.example.com/call/tok9');
    expect(moved.talkUrl).toBe('https://cloud.example.com/call/tok9');
    expect(moved.attendees.map((a) => a.email)).toEqual(['alice@example.com']);

    const untouched = events.find((e) => e.dtstart.toISOString() === '2026-08-12T13:30:00.000Z')!;
    expect(untouched.summary).toBe('Busy');
    expect(untouched.location).toBeUndefined();
    expect(untouched.attendees).toEqual([]);
  });

  it('falls back to the master for fields the exception does not restate', () => {
    const events = expand(
      series([
        'BEGIN:VEVENT', 'UID:moved-1',
        'RECURRENCE-ID:20260805T133000Z',
        'DTSTART:20260805T150000Z',
        'DTEND:20260805T154500Z',
        'END:VEVENT',
      ]),
    );

    const moved = events.find((e) => e.dtstart.toISOString() === '2026-08-05T15:00:00.000Z')!;
    expect(moved.summary).toBe('Busy');
  });

  it('keeps an exception attached to its own series in a multi-UID feed', () => {
    const feed = [
      'BEGIN:VCALENDAR', 'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:series-a', 'SUMMARY:A',
      'DTSTART:20260729T133000Z', 'DTEND:20260729T140000Z',
      'RRULE:FREQ=WEEKLY;COUNT=2',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:series-b', 'SUMMARY:B',
      'DTSTART:20260729T133000Z', 'DTEND:20260729T140000Z',
      'RRULE:FREQ=WEEKLY;COUNT=2',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:series-a', 'SUMMARY:A moved',
      'RECURRENCE-ID:20260805T133000Z',
      'DTSTART:20260806T100000Z', 'DTEND:20260806T101500Z',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const events = parseIcsObjects([{ ics: feed, href: '/cal/feed.ics' }], calMeta, rangeStart, rangeEnd);
    const starts = (uid: string) =>
      events
        .filter((e) => e.uid.startsWith(uid))
        .map((e) => e.dtstart.toISOString())
        .sort();

    expect(starts('series-a')).toEqual(['2026-07-29T13:30:00.000Z', '2026-08-06T10:00:00.000Z']);
    expect(starts('series-b')).toEqual(['2026-07-29T13:30:00.000Z', '2026-08-05T13:30:00.000Z']);
  });

  it('filters on the moved time, so an occurrence pulled into the window is emitted', () => {
    const events = parseIcsObjects(
      [{
        ics: series([
          'BEGIN:VEVENT', 'UID:moved-1', 'SUMMARY:Busy',
          'RECURRENCE-ID:20260819T133000Z',
          'DTSTART:20260810T100000Z',
          'DTEND:20260810T103000Z',
          'END:VEVENT',
        ]),
        href: '/cal/moved.ics',
      }],
      calMeta,
      new Date('2026-08-10T00:00:00Z'),
      new Date('2026-08-11T00:00:00Z'),
    );

    expect(events.map((e) => e.dtstart.toISOString())).toEqual(['2026-08-10T10:00:00.000Z']);
  });
});

describe('parseIcsObjectsAsync', () => {
  const calMeta = { calendarId: 'cal-1', accountId: 'acc-1', color: '#0082c9' };
  const rangeStart = new Date('2026-06-01T00:00:00Z');
  const rangeEnd = new Date('2026-06-30T23:59:59Z');
  const items = [
    { ics: sampleIcs, href: '/cal/s.ics' },
    { ics: allDayIcs, href: '/cal/a.ics' },
    { ics: recurringIcs, href: '/cal/r.ics' },
  ];

  it('produces identical output to the synchronous parser', async () => {
    const sync = parseIcsObjects(items, calMeta, rangeStart, rangeEnd);
    const async = await parseIcsObjectsAsync(items, calMeta, rangeStart, rangeEnd);
    expect(async).toEqual(sync);
  });

  it('still resolves correctly when forced to yield on every item', async () => {
    const events = await parseIcsObjectsAsync(items, calMeta, rangeStart, rangeEnd, 0);
    const sync = parseIcsObjects(items, calMeta, rangeStart, rangeEnd);
    expect(events).toEqual(sync);
    expect(events.length).toBeGreaterThan(0);
  });

  it('still resolves correctly with small chunk size', async () => {
    const events = await parseIcsObjectsAsync(items, calMeta, rangeStart, rangeEnd, 16, 1);
    const sync = parseIcsObjects(items, calMeta, rangeStart, rangeEnd);
    expect(events).toEqual(sync);
    expect(events.length).toBeGreaterThan(0);
  });
});

function ics(lines: string[]): string {
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:series-1',
    ...lines,
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
}

describe('extractDtstartDtend', () => {
  it('reads a UTC date-time pair', () => {
    const b = extractDtstartDtend(ics(['DTSTART:20260803T070000Z', 'DTEND:20260803T080000Z']));
    expect(b?.dtstart.toISOString()).toBe('2026-08-03T07:00:00.000Z');
    expect(b?.dtend.toISOString()).toBe('2026-08-03T08:00:00.000Z');
  });

  it('resolves a TZID date-time to the right instant', () => {
    const b = extractDtstartDtend(
      ics(['DTSTART;TZID=Europe/Paris:20260803T090000', 'DTEND;TZID=Europe/Paris:20260803T100000'])
    );
    expect(b?.dtstart.toISOString()).toBe('2026-08-03T07:00:00.000Z');
  });

  it('reads a date-only pair', () => {
    const b = extractDtstartDtend(ics(['DTSTART;VALUE=DATE:20260803', 'DTEND;VALUE=DATE:20260804']));
    expect(b?.dtstart.getFullYear()).toBe(2026);
    expect(b?.dtstart.getMonth()).toBe(7);
    expect(b?.dtstart.getDate()).toBe(3);
  });

  it('ignores an exception VEVENT and reads the master', () => {
    const withException = [
      'BEGIN:VCALENDAR', 'VERSION:2.0',
      'BEGIN:VEVENT', 'UID:s', 'RECURRENCE-ID:20260810T070000Z',
      'DTSTART:20260810T090000Z', 'DTEND:20260810T100000Z', 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:s',
      'DTSTART:20260803T070000Z', 'DTEND:20260803T080000Z', 'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    expect(extractDtstartDtend(withException)?.dtstart.toISOString()).toBe('2026-08-03T07:00:00.000Z');
  });

  it('returns undefined for unparseable input rather than guessing', () => {
    expect(extractDtstartDtend('not an ics')).toBeUndefined();
    expect(extractDtstartDtend('')).toBeUndefined();
  });

  it('reads the end in its own time zone when it differs from the start', () => {
    const bounds = extractDtstartDtend(
      ics(['DTSTART;TZID=Europe/Paris:20260710T100000', 'DTEND;TZID=America/New_York:20260710T123000']),
    );
    expect(bounds?.dtstart.toISOString()).toBe('2026-07-10T08:00:00.000Z');
    expect(bounds?.dtend.toISOString()).toBe('2026-07-10T16:30:00.000Z');
  });
});

describe('VALARM parsing — alarms', () => {
  const calMeta = { calendarId: 'cal-1', accountId: 'acc-1', color: '#0082c9' };

  const withAlarm = (trigger: string) => `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:alarm-1
SUMMARY:Reminder
DTSTART:20260115T100000Z
DTEND:20260115T110000Z
BEGIN:VALARM
ACTION:DISPLAY
${trigger}
END:VALARM
END:VEVENT
END:VCALENDAR`;

  const minutesFor = (trigger: string) =>
    parseIcsObjects([{ ics: withAlarm(trigger), href: '/cal/a.ics' }], calMeta)[0].alarms;

  it('parses a relative "before" trigger to positive minutes', () => {
    expect(minutesFor('TRIGGER:-PT15M')).toEqual([15]);
    expect(minutesFor('TRIGGER:-P1D')).toEqual([1440]);
  });

  it('parses a relative "after start" trigger to negative minutes', () => {
    expect(minutesFor('TRIGGER:PT9H')).toEqual([-540]);
  });

  it('parses an absolute DATE-TIME trigger relative to the event start', () => {
    expect(minutesFor('TRIGGER;VALUE=DATE-TIME:20260115T094500Z')).toEqual([15]);
    expect(minutesFor('TRIGGER;VALUE=DATE-TIME:20260115T120000Z')).toEqual([-120]);
  });

  it('reports no alarm when the event carries no VALARM', () => {
    const [event] = parseIcsObjects([{ ics: sampleIcs, href: '/cal/event.ics' }], calMeta);
    expect(event.alarms).toBeUndefined();
  });

  it('parses several VALARMs, deduplicated and sorted by lead time', () => {
    const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:alarm-multi
SUMMARY:Multi
DTSTART:20260115T100000Z
DTEND:20260115T110000Z
BEGIN:VALARM
ACTION:DISPLAY
TRIGGER:-PT15M
END:VALARM
BEGIN:VALARM
ACTION:DISPLAY
TRIGGER:-PT1H
END:VALARM
BEGIN:VALARM
ACTION:DISPLAY
TRIGGER:-PT15M
END:VALARM
BEGIN:VALARM
ACTION:DISPLAY
TRIGGER:PT0S
END:VALARM
END:VEVENT
END:VCALENDAR`;
    const [event] = parseIcsObjects([{ ics, href: '/cal/a.ics' }], calMeta);
    expect(event.alarms).toEqual([60, 15, 0]);
  });

  it('skips VALARMs without a usable trigger', () => {
    const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:alarm-bad
SUMMARY:Bad
DTSTART:20260115T100000Z
DTEND:20260115T110000Z
BEGIN:VALARM
ACTION:DISPLAY
END:VALARM
BEGIN:VALARM
ACTION:DISPLAY
TRIGGER:-PT30M
END:VALARM
END:VEVENT
END:VCALENDAR`;
    const [event] = parseIcsObjects([{ ics, href: '/cal/a.ics' }], calMeta);
    expect(event.alarms).toEqual([30]);
  });

  it('maps the no-reminder marker to an explicit empty list', () => {
    const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:alarm-none
SUMMARY:None
DTSTART:20260115T100000Z
DTEND:20260115T110000Z
X-NCM-ALARM-NONE:TRUE
END:VEVENT
END:VCALENDAR`;
    const [event] = parseIcsObjects([{ ics, href: '/cal/a.ics' }], calMeta);
    expect(event.alarms).toEqual([]);
  });

  it('lets the marker win over stray VALARMs', () => {
    const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:alarm-none-2
SUMMARY:None wins
DTSTART:20260115T100000Z
DTEND:20260115T110000Z
X-NCM-ALARM-NONE:TRUE
BEGIN:VALARM
ACTION:DISPLAY
TRIGGER:-PT15M
END:VALARM
END:VEVENT
END:VCALENDAR`;
    const [event] = parseIcsObjects([{ ics, href: '/cal/a.ics' }], calMeta);
    expect(event.alarms).toEqual([]);
  });
});

describe('parseIcsObjects VTODO (Deck cards / tasks)', () => {
  const calMeta = { calendarId: 'deck-1', accountId: 'acc-1', color: '#ff0000' };

  const deckCardTimed = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Nextcloud deck//EN
BEGIN:VTODO
UID:deck-card-42
SUMMARY:Ship the release
DESCRIPTION:Board: Roadmap
DUE:20260815T090000Z
STATUS:NEEDS-ACTION
END:VTODO
END:VCALENDAR`;

  const deckCardAllDay = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Nextcloud deck//EN
BEGIN:VTODO
UID:deck-card-allday
SUMMARY:Review PRs
DUE;VALUE=DATE:20260815
END:VTODO
END:VCALENDAR`;

  const deckCardNoDate = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VTODO
UID:deck-card-nodate
SUMMARY:Someday task
END:VTODO
END:VCALENDAR`;

  const deckCardSpan = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VTODO
UID:deck-card-span
SUMMARY:Sprint
DTSTART:20260815T090000Z
DUE:20260815T173000Z
END:VTODO
END:VCALENDAR`;

  it('parses a DUE-only VTODO with a default 15-minute duration so it renders', () => {
    const events = parseIcsObjects([{ ics: deckCardTimed, href: '/deck/42.ics' }], calMeta);
    expect(events).toHaveLength(1);
    const e = events[0];
    expect(e.uid).toBe('deck-card-42');
    expect(e.summary).toBe('Ship the release');
    expect(e.description).toBe('Board: Roadmap');
    expect(e.allDay).toBe(false);
    expect(e.dtstart.toISOString()).toBe('2026-08-15T09:00:00.000Z');
    // DUE only -> non-zero block ending 15 min later (not a zero-height event).
    expect(e.dtend.toISOString()).toBe('2026-08-15T09:15:00.000Z');
    expect(e.dtend.getTime()).toBeGreaterThan(e.dtstart.getTime());
    expect(e.color).toBe('#ff0000');
    expect(e.calendarId).toBe('deck-1');
    expect(e.isTask).toBe(true);
  });

  it('spans a timed VTODO that carries both DTSTART and DUE', () => {
    const events = parseIcsObjects([{ ics: deckCardSpan, href: '/deck/span.ics' }], calMeta);
    expect(events).toHaveLength(1);
    expect(events[0].allDay).toBe(false);
    expect(events[0].dtstart.toISOString()).toBe('2026-08-15T09:00:00.000Z');
    expect(events[0].dtend.toISOString()).toBe('2026-08-15T17:30:00.000Z');
  });

  it('spans an all-day VTODO that carries both DTSTART and DUE (date-valued)', () => {
    const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VTODO
UID:deck-allday-span
SUMMARY:Multi-day task
DTSTART;VALUE=DATE:20260815
DUE;VALUE=DATE:20260818
END:VTODO
END:VCALENDAR`;
    const events = parseIcsObjects([{ ics, href: '/deck/ads.ics' }], calMeta);
    expect(events).toHaveLength(1);
    const e = events[0];
    expect(e.allDay).toBe(true);
    // Exclusive date-valued end -> last shown day is Aug 17, like an all-day VEVENT.
    expect(e.dtstart.getFullYear()).toBe(2026);
    expect(e.dtstart.getMonth()).toBe(7);
    expect(e.dtstart.getDate()).toBe(15);
    expect(e.dtend.getDate()).toBe(17);
    expect(e.dtend.getTime()).toBeGreaterThan(e.dtstart.getTime());
  });

  it('does not invert a same-day all-day VTODO with DTSTART === DUE', () => {
    const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VTODO
UID:deck-allday-same
SUMMARY:Same-day task
DTSTART;VALUE=DATE:20260815
DUE;VALUE=DATE:20260815
END:VTODO
END:VCALENDAR`;
    const events = parseIcsObjects([{ ics, href: '/deck/same.ics' }], calMeta);
    expect(events).toHaveLength(1);
    const e = events[0];
    expect(e.allDay).toBe(true);
    // Clamped to a single all-day cell rather than ending a day early.
    expect(e.dtend.getTime()).toBe(e.dtstart.getTime());
  });

  it('parses an all-day VTODO (DATE-valued DUE)', () => {
    const events = parseIcsObjects([{ ics: deckCardAllDay, href: '/deck/ad.ics' }], calMeta);
    expect(events).toHaveLength(1);
    expect(events[0].allDay).toBe(true);
    expect(events[0].summary).toBe('Review PRs');
  });

  it('skips a VTODO without any date (cannot place on agenda)', () => {
    const events = parseIcsObjects([{ ics: deckCardNoDate, href: '/deck/nd.ics' }], calMeta);
    expect(events).toHaveLength(0);
  });

  it('marks a VTODO with RRULE as recurring and keeps the raw rule', () => {
    const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VTODO
UID:weekly-report
SUMMARY:Weekly report
DTSTART:20260817T090000Z
DUE:20260817T100000Z
RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR
END:VTODO
END:VCALENDAR`;
    const events = parseIcsObjects([{ ics, href: '/tasks/wr.ics' }], calMeta);
    expect(events).toHaveLength(1);
    const e = events[0];
    expect(e.isTask).toBe(true);
    expect(e.isRecurring).toBe(true);
    expect(e.rrule).toBe('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR');
  });

  it('leaves rrule undefined and isRecurring false on a plain VTODO', () => {
    const events = parseIcsObjects([{ ics: deckCardTimed, href: '/deck/42.ics' }], calMeta);
    expect(events[0].isRecurring).toBe(false);
    expect(events[0].rrule).toBeUndefined();
  });

  it('marks a VTODO completed when STATUS:COMPLETED', () => {
    const ics = `BEGIN:VCALENDAR
BEGIN:VTODO
UID:task-status
SUMMARY:Done via status
DUE:20260815T090000Z
STATUS:COMPLETED
END:VTODO
END:VCALENDAR`;
    const [e] = parseIcsObjects([{ ics, href: '/cal/t1.ics' }], calMeta);
    expect(e.isTask).toBe(true);
    expect(e.taskStatus).toBe('COMPLETED');
    expect(e.taskCompleted).toBe(true);
  });

  it('marks a VTODO completed when only COMPLETED is present', () => {
    const ics = `BEGIN:VCALENDAR
BEGIN:VTODO
UID:task-completed-prop
SUMMARY:Done via timestamp
DUE:20260815T090000Z
COMPLETED:20260814T170000Z
END:VTODO
END:VCALENDAR`;
    const [e] = parseIcsObjects([{ ics, href: '/cal/t2.ics' }], calMeta);
    expect(e.taskCompletedAt?.toISOString()).toBe('2026-08-14T17:00:00.000Z');
    expect(e.taskCompleted).toBe(true);
  });

  it('marks a VTODO completed when PERCENT-COMPLETE is 100', () => {
    const ics = `BEGIN:VCALENDAR
BEGIN:VTODO
UID:task-percent
SUMMARY:Done via percent
DUE:20260815T090000Z
PERCENT-COMPLETE:100
END:VTODO
END:VCALENDAR`;
    const [e] = parseIcsObjects([{ ics, href: '/cal/t3.ics' }], calMeta);
    expect(e.taskPercent).toBe(100);
    expect(e.taskCompleted).toBe(true);
  });

  it('treats STATUS:CANCELLED as completed for display', () => {
    const ics = `BEGIN:VCALENDAR
BEGIN:VTODO
UID:task-cancelled
SUMMARY:Cancelled task
DUE:20260815T090000Z
STATUS:CANCELLED
END:VTODO
END:VCALENDAR`;
    const [e] = parseIcsObjects([{ ics, href: '/cal/t4.ics' }], calMeta);
    expect(e.taskStatus).toBe('CANCELLED');
    expect(e.taskCompleted).toBe(true);
  });

  it('keeps an open VTODO uncompleted (STATUS:NEEDS-ACTION, partial percent)', () => {
    const [e] = parseIcsObjects([{ ics: deckCardTimed, href: '/deck/42.ics' }], calMeta);
    expect(e.taskStatus).toBe('NEEDS-ACTION');
    expect(e.taskCompletedAt).toBeUndefined();
    expect(e.taskCompleted).toBe(false);
  });
});

describe('a deleted occurrence stays deleted', () => {
  const calMeta2 = { calendarId: 'cal-1', accountId: 'acc-1', color: '#0082c9' };
  const rangeStart = new Date('2026-08-01T00:00:00Z');
  const rangeEnd = new Date('2026-10-01T00:00:00Z');

  const orphanedFork = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:weekly-1
DTSTAMP:20260801T090000Z
DTSTART;TZID=Europe/Paris:20260805T140000
DTEND;TZID=Europe/Paris:20260805T150000
RRULE:FREQ=WEEKLY;BYDAY=WE
EXDATE;TZID=Europe/Paris:20260826T140000
SUMMARY:Weekly 14h
END:VEVENT
BEGIN:VEVENT
UID:weekly-1
DTSTAMP:20260801T090000Z
RECURRENCE-ID;TZID=Europe/Paris:20260826T140000
DTSTART;TZID=Europe/Paris:20260826T160000
DTEND;TZID=Europe/Paris:20260826T170000
SUMMARY:Weekly 14h (moved)
END:VEVENT
END:VCALENDAR`;

  it('drops an EXDATE-ed instance that still carries a RECURRENCE-ID override', () => {
    const events = parseIcsObjects(
      [{ ics: orphanedFork, href: '/c/weekly-1.ics' }],
      calMeta2,
      rangeStart,
      rangeEnd,
    );
    expect(events.map((e) => e.summary)).not.toContain('Weekly 14h (moved)');
    expect(
      events.some((e) => e.recurrenceId?.toISOString() === '2026-08-26T12:00:00.000Z'),
    ).toBe(false);
  });

  it('keeps an override whose instance is not excluded', () => {
    const noExdate = orphanedFork.replace('EXDATE;TZID=Europe/Paris:20260826T140000\n', '');
    const events = parseIcsObjects(
      [{ ics: noExdate, href: '/c/weekly-1.ics' }],
      calMeta2,
      rangeStart,
      rangeEnd,
    );
    expect(events.map((e) => e.summary)).toContain('Weekly 14h (moved)');
  });

  it('honours an EXDATE written in UTC against a zoned series', () => {
    const utcExdate = orphanedFork
      .replace('EXDATE;TZID=Europe/Paris:20260826T140000', 'EXDATE:20260826T120000Z');
    const events = parseIcsObjects(
      [{ ics: utcExdate, href: '/c/weekly-1.ics' }],
      calMeta2,
      rangeStart,
      rangeEnd,
    );
    expect(events.map((e) => e.summary)).not.toContain('Weekly 14h (moved)');
  });
});

// ical.js falls back to floating wall-clock comparison when the resource carries no
// VTIMEZONE for the DTSTART TZID, so an EXDATE stated in any other zone excluded
// nothing and the occurrence the server had removed came back at every sync.
describe('EXDATE matching does not depend on VTIMEZONE being present', () => {
  const calMeta3 = { calendarId: 'cal-1', accountId: 'acc-1', color: '#0082c9' };
  const rangeStart = new Date('2026-08-01T00:00:00Z');
  const rangeEnd = new Date('2026-10-01T00:00:00Z');
  const deletedSlot = '2026-08-26T12:00:00.000Z';

  // Weekly Wed 14:00 Europe/Paris, no VTIMEZONE — the shape the app itself writes.
  const withExdate = (exdateLine: string) => `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:weekly-tz
DTSTAMP:20260801T090000Z
DTSTART;TZID=Europe/Paris:20260805T140000
DTEND;TZID=Europe/Paris:20260805T150000
RRULE:FREQ=WEEKLY;BYDAY=WE
${exdateLine}
SUMMARY:Weekly 14h
END:VEVENT
END:VCALENDAR`;

  const occurrences = (exdateLine: string) =>
    parseIcsObjects(
      [{ ics: withExdate(exdateLine), href: '/c/weekly-tz.ics' }],
      calMeta3,
      rangeStart,
      rangeEnd,
    ).map((e) => e.dtstart.toISOString());

  it.each([
    ['same zone as DTSTART', 'EXDATE;TZID=Europe/Paris:20260826T140000'],
    ['UTC with Z suffix', 'EXDATE:20260826T120000Z'],
    ['TZID=UTC', 'EXDATE;TZID=UTC:20260826T120000'],
    ['a third zone', 'EXDATE;TZID=America/New_York:20260826T080000'],
  ])('excludes the instance when EXDATE is written in %s', (_label, exdateLine) => {
    const got = occurrences(exdateLine);
    expect(got).not.toContain(deletedSlot);
    expect(got).toContain('2026-08-19T12:00:00.000Z');
    expect(got).toContain('2026-09-02T12:00:00.000Z');
  });

  it('keeps every occurrence when there is no EXDATE at all', () => {
    const got = occurrences('X-NOTHING:1');
    expect(got).toContain(deletedSlot);
  });
});

describe('recurring expansion — iteration bound', () => {
  const calMeta = { calendarId: 'cal-1', accountId: 'acc-1', color: '#0082c9' };

  const minutelyFrom2000Ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:minutely-noise
SUMMARY:Noise
DTSTART:20000101T000000Z
DTEND:20000101T001500Z
RRULE:FREQ=MINUTELY
END:VEVENT
END:VCALENDAR`;

  it('terminates on an unbounded high-frequency RRULE that never reaches the window', () => {
    // FREQ=MINUTELY since 2000 would need ~13M iterations to reach 2026 —
    // the iteration cap must cut expansion instead of hanging the JS thread.
    const started = Date.now();
    const events = parseIcsObjects(
      [{ ics: minutelyFrom2000Ics, href: '/cal/noise.ics' }],
      calMeta,
      new Date('2026-01-01T00:00:00Z'),
      new Date('2026-02-01T00:00:00Z'),
    );
    expect(Date.now() - started).toBeLessThan(3000);
    expect(events).toEqual([]);
  });
});

describe('TRANSP/STATUS parsing', () => {
  const calMeta = { calendarId: 'cal-1', accountId: 'acc-1', color: '#0082c9' };
  const withProps = (props: string) => sampleIcs.replace('END:VEVENT', `${props}\nEND:VEVENT`);
  const parseOne = (props: string) =>
    parseIcsObjects([{ ics: withProps(props), href: '/cal/e.ics' }], calMeta)[0];

  it('keeps valid TRANSP and STATUS values', () => {
    const event = parseOne('TRANSP:TRANSPARENT\nSTATUS:TENTATIVE');
    expect(event.transp).toBe('transparent');
    expect(event.status).toBe('tentative');
  });

  it('normalizes values to lowercase', () => {
    const event = parseOne('TRANSP:Opaque\nSTATUS:Cancelled');
    expect(event.transp).toBe('opaque');
    expect(event.status).toBe('cancelled');
  });

  it('drops values outside the event unions', () => {
    const event = parseOne('TRANSP:TRANSPARENT-ISH\nSTATUS:NEEDS-ACTION');
    expect(event.transp).toBeUndefined();
    expect(event.status).toBeUndefined();
  });

  it('leaves both fields undefined when the props are absent', () => {
    const [event] = parseIcsObjects([{ ics: sampleIcs, href: '/cal/e.ics' }], calMeta);
    expect(event.transp).toBeUndefined();
    expect(event.status).toBeUndefined();
  });

  it('lets a RECURRENCE-ID override carry its own values over the master ones', () => {
    const ics = [
      'BEGIN:VCALENDAR', 'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:series-1', 'SUMMARY:Standup',
      'DTSTART:20260729T133000Z', 'DTEND:20260729T140000Z',
      'RRULE:FREQ=WEEKLY;COUNT=2',
      'TRANSP:OPAQUE', 'STATUS:CONFIRMED',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:series-1', 'SUMMARY:Standup',
      'RECURRENCE-ID:20260729T133000Z',
      'DTSTART:20260729T133000Z', 'DTEND:20260729T140000Z',
      'TRANSP:TRANSPARENT', 'STATUS:CANCELLED',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const events = parseIcsObjects(
      [{ ics, href: '/cal/s.ics' }],
      calMeta,
      new Date('2026-07-27T00:00:00Z'),
      new Date('2026-08-24T00:00:00Z'),
    );

    const overridden = events.find((e) => e.dtstart.toISOString() === '2026-07-29T13:30:00.000Z')!;
    expect(overridden.transp).toBe('transparent');
    expect(overridden.status).toBe('cancelled');

    const plain = events.find((e) => e.dtstart.toISOString() === '2026-08-05T13:30:00.000Z')!;
    expect(plain.transp).toBe('opaque');
    expect(plain.status).toBe('confirmed');
  });

  it('does not preserve server STATUS/TRANSP as extra lines on rewrite', () => {
    const extras = extractExtraVeventLines(withProps('TRANSP:TRANSPARENT\nSTATUS:CANCELLED'));
    expect(extras.join('\n')).not.toContain('TRANSP');
    expect(extras.join('\n')).not.toContain('STATUS');
  });
});

describe('per-event COLOR', () => {
  const meta = { calendarId: 'c1', accountId: 'a1', color: '#0082c9' };
  const ics = (color?: string) => [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:color-1',
    'DTSTART:20260601T100000Z', 'DTEND:20260601T110000Z', 'SUMMARY:Colored',
    ...(color ? [`COLOR:${color}`] : []),
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');

  it('reads CSS color names and hex values as hex', () => {
    expect(parseIcsObjects([{ ics: ics('darkorchid'), href: '/c/1.ics' }], meta)[0].eventColor).toBe('#9932cc');
    expect(parseIcsObjects([{ ics: ics('#E91E63'), href: '/c/1.ics' }], meta)[0].eventColor).toBe('#e91e63');
  });

  it('leaves eventColor unset without COLOR or with an unknown value', () => {
    expect(parseIcsObjects([{ ics: ics(), href: '/c/1.ics' }], meta)[0].eventColor).toBeUndefined();
    expect(parseIcsObjects([{ ics: ics('not-a-color'), href: '/c/1.ics' }], meta)[0].eventColor).toBeUndefined();
  });
});

describe('GEO coordinates', () => {
  const calMeta = { calendarId: 'cal-1', accountId: 'acc-1', color: '#0082c9' };

  const geoIcs = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:geo-1
SUMMARY:Offsite
DTSTART:20260601T140000Z
DTEND:20260601T150000Z
LOCATION:47 rue de la Paix\\, Paris
GEO:48.8698;2.3314
END:VEVENT
END:VCALENDAR`;

  it('parses GEO:lat;lon into event.geo', () => {
    const [event] = parseIcsObjects([{ ics: geoIcs, href: '/cal/geo.ics' }], calMeta);
    expect(event.geo).toEqual({ lat: 48.8698, lon: 2.3314 });
  });

  it('keeps negative and decimal coordinates', () => {
    const ics = `BEGIN:VCALENDAR
BEGIN:VEVENT
UID:geo-neg
SUMMARY:x
DTSTART:20260601T140000Z
DTEND:20260601T150000Z
GEO:-33.8688;151.2093
END:VEVENT
END:VCALENDAR`;
    const [event] = parseIcsObjects([{ ics, href: '/cal/g.ics' }], calMeta);
    expect(event.geo).toEqual({ lat: -33.8688, lon: 151.2093 });
  });

  it('falls back to the X-APPLE-STRUCTURED-LOCATION URI when GEO is absent', () => {
    const ics = `BEGIN:VCALENDAR
BEGIN:VEVENT
UID:geo-apple
SUMMARY:x
DTSTART:20260601T140000Z
DTEND:20260601T150000Z
X-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-APPLE-ABLABEL="Maison";X-TITLE="12 rue Victor Hugo":geo:48.8566,2.3522
END:VEVENT
END:VCALENDAR`;
    const [event] = parseIcsObjects([{ ics, href: '/cal/a.ics' }], calMeta);
    expect(event.geo).toEqual({ lat: 48.8566, lon: 2.3522 });
  });

  it('uses the X-TITLE parameter as location when LOCATION is empty', () => {
    const ics = `BEGIN:VCALENDAR
BEGIN:VEVENT
UID:geo-title
SUMMARY:x
DTSTART:20260601T140000Z
DTEND:20260601T150000Z
X-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-TITLE="Bureau Nantes":geo:47.2184,-1.5536
END:VEVENT
END:VCALENDAR`;
    const [event] = parseIcsObjects([{ ics, href: '/cal/t.ics' }], calMeta);
    expect(event.location).toBe('Bureau Nantes');
    expect(event.geo).toEqual({ lat: 47.2184, lon: -1.5536 });
  });

  it('prefers GEO over X-APPLE-STRUCTURED-LOCATION', () => {
    const ics = `BEGIN:VCALENDAR
BEGIN:VEVENT
UID:geo-both
SUMMARY:x
DTSTART:20260601T140000Z
DTEND:20260601T150000Z
GEO:48.8;2.3
X-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-TITLE="Autre":geo:10.0,10.0
END:VEVENT
END:VCALENDAR`;
    const [event] = parseIcsObjects([{ ics, href: '/cal/b.ics' }], calMeta);
    expect(event.geo).toEqual({ lat: 48.8, lon: 2.3 });
  });

  it.each([
    ['GEO:91;2', 'latitude above +90'],
    ['GEO:-91;2', 'latitude below -90'],
    ['GEO:48;181', 'longitude above +180'],
    ['GEO:48;-181', 'longitude below -180'],
    ['GEO:48', 'single value'],
    ['GEO:', 'empty value'],
  ])('rejects invalid coordinates (%s — %s)', (line) => {
    const ics = `BEGIN:VCALENDAR
BEGIN:VEVENT
UID:geo-bad
SUMMARY:x
DTSTART:20260601T140000Z
DTEND:20260601T150000Z
${line}
END:VEVENT
END:VCALENDAR`;
    const [event] = parseIcsObjects([{ ics, href: '/cal/bad.ics' }], calMeta);
    expect(event.geo).toBeUndefined();
  });

  it('reads GEO on a RECURRENCE-ID exception', () => {
    const ics = `BEGIN:VCALENDAR
BEGIN:VEVENT
UID:geo-rec
SUMMARY:x
DTSTART:20260601T140000Z
DTEND:20260601T150000Z
RRULE:FREQ=DAILY;COUNT=3
GEO:48.8;2.3
END:VEVENT
BEGIN:VEVENT
UID:geo-rec
RECURRENCE-ID:20260602T140000Z
SUMMARY:x
DTSTART:20260602T150000Z
DTEND:20260602T160000Z
GEO:45.7;4.8
END:VEVENT
END:VCALENDAR`;
    const events = parseIcsObjects(
      [{ ics, href: '/cal/r.ics' }],
      calMeta,
      new Date('2026-06-01T00:00:00Z'),
      new Date('2026-06-04T00:00:00Z'),
    );
    const moved = events.find(
      (e) => e.recurrenceId?.getTime() === Date.parse('2026-06-02T14:00:00Z'),
    );
    expect(moved?.geo).toEqual({ lat: 45.7, lon: 4.8 });
    const plain = events.find((e) => e.recurrenceId?.getTime() === Date.parse('2026-06-01T14:00:00Z'));
    expect(plain?.geo).toEqual({ lat: 48.8, lon: 2.3 });
  });

  it('parses GEO on a VTODO', () => {
    const ics = `BEGIN:VCALENDAR
BEGIN:VTODO
UID:todo-geo
SUMMARY:Buy supplies
DTSTART:20260601T140000Z
GEO:48.8566;2.3522
END:VTODO
END:VCALENDAR`;
    const [event] = parseIcsObjects([{ ics, href: '/cal/todo.ics' }], calMeta);
    expect(event.geo).toEqual({ lat: 48.8566, lon: 2.3522 });
  });
});

describe('dropLocationBoundLines', () => {
  it('drops GEO and X-APPLE location-bound properties, keeps the rest', () => {
    const lines = [
      'GEO:48.8;2.35',
      'X-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-TITLE="Maison":geo:48.8,2.35',
      'X-APPLE-AB-TRAVELTIME:PT15M',
      'X-APPLE-ABLABEL:Maison',
      'X-CUSTOM-FIELD:keep-me',
      'URL:https://example.com',
    ];
    const kept = dropLocationBoundLines(lines);
    expect(kept).toEqual(['X-CUSTOM-FIELD:keep-me', 'URL:https://example.com']);
  });

  it('matches property names case-insensitively and before parameters', () => {
    const kept = dropLocationBoundLines([
      'geo:48.8;2.35',
      'Geo:48.8;2.35',
      'X-APPLE-STRUCTURED-LOCATION:geo:1,1',
    ]);
    expect(kept).toEqual([]);
  });
});

describe('ATTACH parsing — event attachments', () => {
  const calMeta = { calendarId: 'cal-1', accountId: 'acc-1', color: '#0082c9' };

  const attachIcs = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:attach-1
DTSTART:20260601T140000Z
DTEND:20260601T150000Z
SUMMARY:Meeting with files
ATTACH;FMTTYPE=application/pdf;FILENAME=agenda.pdf;SIZE=10240:https://cloud.example.com/remote.php/dav/files/user/agenda.pdf
ATTACH;ENCODING=BASE64;VALUE=BINARY;FMTTYPE=text/plain:aGVsbG8gd29ybGQ=
END:VEVENT
END:VCALENDAR`;

  it('parses URI attachments with FMTTYPE/FILENAME/SIZE params', () => {
    const [e] = parseIcsObjects([{ ics: attachIcs, href: '/c/e.ics' }], calMeta);
    expect(e.attachments).toHaveLength(2);
    const uri = e.attachments![0];
    expect(uri.uri).toBe('https://cloud.example.com/remote.php/dav/files/user/agenda.pdf');
    expect(uri.filename).toBe('agenda.pdf');
    expect(uri.fmttype).toBe('application/pdf');
    expect(uri.size).toBe(10240);
  });

  it('parses embedded base64 attachments and estimates their size', () => {
    const [e] = parseIcsObjects([{ ics: attachIcs, href: '/c/e.ics' }], calMeta);
    const embedded = e.attachments![1];
    expect(embedded.uri).toBeUndefined();
    expect(embedded.base64).toBe('aGVsbG8gd29ybGQ=');
    expect(embedded.fmttype).toBe('text/plain');
    expect(embedded.size).toBe(11);
  });

  it('derives the filename from the URI path when FILENAME is absent', () => {
    const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:attach-2
DTSTART:20260601T140000Z
DTEND:20260601T150000Z
ATTACH:https://cloud.example.com/s/Manual%20v2.pdf?download=1
END:VEVENT
END:VCALENDAR`;
    const [e] = parseIcsObjects([{ ics, href: '/c/e.ics' }], calMeta);
    expect(e.attachments![0].filename).toBe('Manual v2.pdf');
  });

  it('parses multiple ATTACH properties and dedupes identical URIs', () => {
    const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:attach-3
DTSTART:20260601T140000Z
DTEND:20260601T150000Z
ATTACH:https://example.com/a.pdf
ATTACH:https://example.com/a.pdf
ATTACH:https://example.com/b.png
END:VEVENT
END:VCALENDAR`;
    const [e] = parseIcsObjects([{ ics, href: '/c/e.ics' }], calMeta);
    expect(e.attachments!.map((a) => a.uri)).toEqual([
      'https://example.com/a.pdf',
      'https://example.com/b.png',
    ]);
  });

  it('parses attachments on VTODO', () => {
    const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VTODO
UID:todo-attach
DTSTART:20260601T140000Z
SUMMARY:Task with file
ATTACH;FILENAME=spec.txt:https://example.com/spec.txt
END:VTODO
END:VCALENDAR`;
    const [e] = parseIcsObjects([{ ics, href: '/c/t.ics' }], calMeta);
    expect(e.isTask).toBe(true);
    expect(e.attachments).toEqual([
      { uri: 'https://example.com/spec.txt', filename: 'spec.txt', fmttype: undefined, size: undefined },
    ]);
  });

  it('returns no attachments when the event has none', () => {
    const [e] = parseIcsObjects([{ ics: sampleIcs, href: '/c/e.ics' }], calMeta);
    expect(e.attachments).toEqual([]);
  });

  it('strips base64 payloads from recurrence occurrences but keeps an inline marker', () => {
    const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:attach-rec
DTSTART:20260601T140000Z
DTEND:20260601T150000Z
RRULE:FREQ=DAILY;COUNT=3
ATTACH;ENCODING=BASE64;VALUE=BINARY;FMTTYPE=text/plain;FILENAME=note.txt:aGVsbG8=
ATTACH;FMTTYPE=application/pdf;FILENAME=a.pdf:https://example.com/a.pdf
END:VEVENT
END:VCALENDAR`;
    const events = parseIcsObjects(
      [{ ics, href: '/c/r.ics' }],
      calMeta,
      new Date('2026-06-01T00:00:00Z'),
      new Date('2026-06-10T00:00:00Z'),
    );
    expect(events.length).toBe(3);
    for (const e of events) {
      expect(e.attachments).toHaveLength(2);
      const embedded = e.attachments!.find((a) => a.filename === 'note.txt');
      expect(embedded).toEqual({
        filename: 'note.txt',
        fmttype: 'text/plain',
        size: 5,
        base64: undefined,
        inline: true,
        digest: base64Fingerprint('aGVsbG8='),
      });
      const linked = e.attachments!.find((a) => a.filename === 'a.pdf');
      expect(linked?.uri).toBe('https://example.com/a.pdf');
      expect(linked?.inline).toBeUndefined();
    }
  });

  it('strips oversized embedded payloads from stored events but keeps an inline marker', () => {
    const bigBase64 = 'A'.repeat(100 * 1024); // ~75 KB decoded, above the 64 KB threshold
    const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:attach-big
DTSTART:20260601T140000Z
DTEND:20260601T150000Z
ATTACH;ENCODING=BASE64;VALUE=BINARY;FMTTYPE=application/octet-stream;FILENAME=big.bin:${bigBase64}
END:VEVENT
END:VCALENDAR`;
    const [e] = parseIcsObjects([{ ics, href: '/c/big.ics' }], calMeta);
    expect(e.attachments).toEqual([
      {
        filename: 'big.bin',
        fmttype: 'application/octet-stream',
        size: 76800,
        base64: undefined,
        inline: true,
        digest: base64Fingerprint(bigBase64),
      },
    ]);
  });

  it('strips oversized embedded payloads on VTODO too', () => {
    const bigBase64 = 'A'.repeat(100 * 1024);
    const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VTODO
UID:todo-big
DTSTART:20260601T140000Z
ATTACH;ENCODING=BASE64;VALUE=BINARY;FILENAME=big.bin:${bigBase64}
END:VTODO
END:VCALENDAR`;
    const [e] = parseIcsObjects([{ ics, href: '/c/t.ics' }], calMeta);
    expect(e.attachments![0].base64).toBeUndefined();
    expect(e.attachments![0].inline).toBe(true);
  });
});

describe('the end date of a series', () => {
  it.each([
    ['Europe/Paris', '20270106T233000', '20270127T225959Z', 4],
    ['America/New_York', '20270106T100000', '20270127T145959Z', 3],
  ])('is compared in the time zone of the series (%s)', (zone, start, until, count) => {
    const ics = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:evening', 'SUMMARY:Evening', `DTSTART;TZID=${zone}:${start}`, 'DURATION:PT15M',
      `RRULE:FREQ=WEEKLY;UNTIL=${until}`, 'END:VEVENT', 'END:VCALENDAR', '',
    ].join('\r\n');
    const events = parseIcsObjects(
      [{ ics, href: '/c/evening.ics' }], { calendarId: 'c', accountId: 'a', color: '#111111' },
      new Date('2027-01-01T00:00:00Z'), new Date('2027-03-01T00:00:00Z'),
    );
    expect(events).toHaveLength(count);
  });
});

describe('an occurrence changed from another time zone', () => {
  it.each([
    ['UTC', 'RECURRENCE-ID:20270113T223000Z'],
    ['New York', 'RECURRENCE-ID;TZID=America/New_York:20270113T173000'],
  ])('replaces the original when its slot is written in %s', (_zone, slot) => {
    const ics = [
      'BEGIN:VCALENDAR', 'VERSION:2.0',
      'BEGIN:VEVENT', 'UID:evening', 'SUMMARY:Evening', 'DTSTART;TZID=Europe/Paris:20270106T233000', 'DURATION:PT15M', 'RRULE:FREQ=WEEKLY;COUNT=3', 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:evening', 'SUMMARY:Moved', slot, 'DTSTART;TZID=Europe/Paris:20270114T200000', 'DURATION:PT15M', 'END:VEVENT',
      'END:VCALENDAR', '',
    ].join('\r\n');
    const events = parseIcsObjects(
      [{ ics, href: '/c/evening.ics' }], { calendarId: 'c', accountId: 'a', color: '#111111' },
      new Date('2027-01-01T00:00:00Z'), new Date('2027-03-01T00:00:00Z'),
    );
    expect(events.map(({ summary }) => summary).sort()).toEqual(['Evening', 'Evening', 'Moved']);
    expect(events.find(({ summary }) => summary === 'Moved')?.recurrenceId).toEqual(new Date('2027-01-13T22:30:00Z'));
  });
});
