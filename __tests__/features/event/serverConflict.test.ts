import { sameVersion, serverVersionOf } from '@/features/event/utils/serverConflict';
import { parseIcsObjects } from '@/utils/caldav-parse';
import type { CalendarEvent } from '@/types';

const event: CalendarEvent = {
  uid: 'lunch',
  href: '/calendars/alice/personal/lunch.ics',
  calendarId: 'personal',
  accountId: 'acc-1',
  summary: 'Lunch',
  description: 'Bring cash',
  location: undefined,
  dtstart: new Date('2026-12-28T11:00:00.250Z'),
  dtend: new Date('2026-12-28T12:00:00.250Z'),
  allDay: false,
  color: '#0082c9',
  attendees: [{ email: 'bob@example.org' }],
  isRecurring: false,
};

function serverIcs(overrides: Record<string, string> = {}, extra: string[] = []): string {
  const properties: Record<string, string> = {
    UID: 'lunch',
    SUMMARY: 'Lunch',
    DESCRIPTION: 'Bring cash',
    DTSTART: '20261228T110000Z',
    DTEND: '20261228T120000Z',
    'ATTENDEE;PARTSTAT=NEEDS-ACTION': 'mailto:bob@example.org',
    ...overrides,
  };
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT',
    ...Object.entries(properties).map(([name, value]) => `${name}:${value}`),
    ...extra,
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
}

function changedOnServer(local: CalendarEvent, ics: string, scope: 'all' | 'this' = 'all'): boolean {
  const serverEvent = serverVersionOf(local, ics, scope);
  return !serverEvent || !sameVersion(local, serverEvent);
}

describe('sameVersion', () => {
  it('accepts the version the user is looking at', () => {
    expect(changedOnServer(event, serverIcs())).toBe(false);
  });

  it('ignores what the server adds on its own', () => {
    expect(changedOnServer(event, serverIcs({}, [
      'STATUS:CONFIRMED',
      'TRANSP:OPAQUE',
      'SEQUENCE:4',
      'ORGANIZER:mailto:alice@example.org',
      'ATTENDEE;PARTSTAT=ACCEPTED:mailto:alice@example.org',
    ]))).toBe(false);
  });

  it.each([
    ['title', { SUMMARY: 'Lunch with Bob' }],
    ['description', { DESCRIPTION: 'Bring a card' }],
    ['location', { LOCATION: 'Cafe' }],
    ['start', { DTSTART: '20261228T103000Z' }],
    ['end', { DTEND: '20261228T123000Z' }],
    ['status', { STATUS: 'CANCELLED' }],
  ])('detects another %s', (_name, overrides) => {
    expect(changedOnServer(event, serverIcs(overrides as Record<string, string>))).toBe(true);
  });

  it.each([
    ['an added attendee', ['ATTENDEE:mailto:carol@example.org']],
    ['an alarm', ['BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT30M', 'END:VALARM']],
    ['another availability', ['TRANSP:TRANSPARENT']],
    ['a new recurrence', ['RRULE:FREQ=DAILY;COUNT=5']],
  ])('detects %s', (_name, extra) => {
    expect(changedOnServer(event, serverIcs({}, extra))).toBe(true);
  });

  it('detects another recurrence rule', () => {
    const occurrence = {
      ...event,
      isRecurring: true,
      rrule: 'RRULE:FREQ=DAILY;COUNT=5',
      uid: `lunch_occ_${Date.UTC(2026, 11, 28, 11) / 1000}`,
    };
    expect(changedOnServer(occurrence, serverIcs({}, ['RRULE:FREQ=DAILY;COUNT=5']))).toBe(false);
    expect(changedOnServer(occurrence, serverIcs({}, ['RRULE:FREQ=DAILY;COUNT=30']))).toBe(true);
  });

  it('accepts attendees without an address', () => {
    const rooms = ['ATTENDEE;PARTSTAT=ACCEPTED:mailto:', 'ATTENDEE;PARTSTAT=DECLINED:mailto:'];
    const local = { ...event, attendees: [...event.attendees, { email: '', partstat: 'accepted' }, { email: '', partstat: 'declined' }] };
    expect(changedOnServer(local, serverIcs({}, rooms))).toBe(false);
  });

  it('accepts a recurring all-day event whose end equals its start', () => {
    const ics = serverIcs({}, ['RRULE:FREQ=DAILY;COUNT=5'])
      .replace('DTSTART:20261228T110000Z', 'DTSTART;VALUE=DATE:20261228')
      .replace('DTEND:20261228T120000Z', 'DTEND;VALUE=DATE:20261228');
    const [local] = parseIcsObjects(
      [{ ics, href: event.href }],
      { calendarId: 'personal', accountId: 'acc-1', color: '#0082c9' },
      new Date('2026-12-01'), new Date('2027-01-31'),
    );
    expect(changedOnServer(local, ics)).toBe(false);
  });

  it('detects the answer of an attendee', () => {
    const answered = serverIcs().replace('PARTSTAT=NEEDS-ACTION', 'PARTSTAT=ACCEPTED');
    expect(changedOnServer(event, answered)).toBe(true);
  });

  it('compares the opened occurrence of a series', () => {
    const series = serverIcs({}, ['RRULE:FREQ=DAILY;COUNT=5']);
    const occurrence = {
      ...event,
      isRecurring: true,
      rrule: 'RRULE:FREQ=DAILY;COUNT=5',
      uid: `lunch_occ_${Date.UTC(2026, 11, 30, 11) / 1000}`,
      dtstart: new Date('2026-12-30T11:00:00Z'),
      dtend: new Date('2026-12-30T12:00:00Z'),
    };
    expect(changedOnServer(occurrence, series)).toBe(false);
    expect(changedOnServer(occurrence, series.replace('SUMMARY:Lunch', 'SUMMARY:Dinner'))).toBe(true);
    expect(changedOnServer(occurrence, series.replace('END:VEVENT', 'EXDATE:20261230T110000Z\r\nEND:VEVENT'))).toBe(true);
  });

  it('recognises an occurrence of a series moved in the app and not synced yet', () => {
    const occurrence = {
      ...event,
      isRecurring: true,
      rrule: 'RRULE:FREQ=DAILY;COUNT=5',
      uid: `lunch_occ_${Date.UTC(2026, 11, 30, 9) / 1000}`,
      dtstart: new Date('2026-12-30T11:00:00Z'),
      dtend: new Date('2026-12-30T12:00:00Z'),
    };
    const series = serverIcs({}, ['RRULE:FREQ=DAILY;COUNT=5']);
    expect(changedOnServer(occurrence, series)).toBe(false);
    expect(changedOnServer(occurrence, series, 'this')).toBe(true);
  });
});
