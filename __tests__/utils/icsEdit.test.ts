import { eventToInput } from '@/features/calendar/utils/eventToInput';
import type { Account, CalendarEvent } from '@/types';
import { parseIcsObjects } from '@/utils/caldav-parse';
import { answerInvitation, editWholeEvent, endSeriesBefore, removeOccurrence } from '@/utils/icsEdit';

const TRICKY_TEXT = 'notes END:VEVENT more BEGIN:VEVENT UID:evil RRULE:FREQ=DAILY';
const PARIS = [
  'BEGIN:VTIMEZONE', 'TZID:Europe/Paris', 'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100',
  'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD', 'END:VTIMEZONE',
];

function weekly(...lines: string[]): string {
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', ...PARIS, 'BEGIN:VEVENT', 'UID:weekly', 'SEQUENCE:2', 'SUMMARY:Weekly', `DESCRIPTION:${TRICKY_TEXT}`,
    'DTSTART;TZID=Europe/Paris:20270106T233000', 'DTEND;TZID=Europe/Paris:20270106T234500', ...lines, 'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n');
}

function occurrences(ics: string): CalendarEvent[] {
  return parseIcsObjects(
    [{ ics, href: 'weekly.ics' }], { calendarId: 'c', accountId: 'a', color: '#111111' },
    new Date('2027-01-01T00:00:00Z'), new Date('2027-03-01T00:00:00Z'),
  );
}

const unfold = (ics: string) => ics.replace(/\r\n[ \t]/g, '');
const starts = (ics: string) => occurrences(ics).map(({ dtstart }) => dtstart.toISOString());

describe('editing a series in place', () => {
  const ics = weekly('RRULE:FREQ=WEEKLY;COUNT=4');

  it('ends the series before an occurrence and leaves the time zone rules alone', () => {
    const ended = endSeriesBefore(ics, occurrences(ics)[2])!;
    expect(starts(ended)).toEqual(starts(ics).slice(0, 2));
    expect(unfold(ended)).toContain('RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU\r\n');
    expect(ended.match(/UNTIL=/g)).toHaveLength(1);
    expect(unfold(ended)).toContain('SEQUENCE:3');
  });

  it('is not fooled by calendar keywords inside a text', () => {
    const edited = removeOccurrence(ics, occurrences(ics)[1]);
    expect(starts(edited)).toEqual(starts(ics).filter((_start, index) => index !== 1));
    expect(occurrences(edited)[0].description).toBe(TRICKY_TEXT);
  });

  it('excludes an occurrence only once', () => {
    const [first] = occurrences(ics);
    expect(removeOccurrence(removeOccurrence(ics, first), first).match(/EXDATE/g)).toHaveLength(1);
  });

  it('never writes a bare carriage return', () => {
    const [event] = occurrences(ics);
    const after = { ...eventToInput(event, { email: 'me@example.org' } as Account), description: 'one\rtwo\r\nthree' };
    const edited = editWholeEvent(ics, { before: event, after, timezone: 'Europe/Paris' });
    expect(edited.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    expect(occurrences(edited)[0].description).toBe('one\ntwo\nthree');
  });
});

describe('answerInvitation', () => {
  const ics = weekly(
    'RRULE:FREQ=WEEKLY;COUNT=2', 'ATTENDEE;CN=Bob;PARTSTAT=ACCEPTED:mailto:bob@example.org',
    'ATTENDEE;CN="Alice; Operations";ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TR', ' UE:mailto:Alice@Example.org',
    'BEGIN:VALARM', 'ACTION:EMAIL', 'TRIGGER:-PT5M', 'ATTENDEE:mailto:alice@example.org', 'END:VALARM',
  );

  it('changes only the answer of the user', () => {
    const answered = unfold(answerInvitation(ics, occurrences(ics)[0], 'alice@example.org', 'TENTATIVE')!);
    expect(answered).toContain('ATTENDEE;CN="Alice; Operations";ROLE=REQ-PARTICIPANT;PARTSTAT=TENTATIVE;RSVP=TRUE:mailto:Alice@Example.org');
    expect(answered).toContain('ATTENDEE;CN=Bob;PARTSTAT=ACCEPTED:mailto:bob@example.org');
    expect(answered).toContain('\r\nATTENDEE:mailto:alice@example.org');
  });

  it('says so when the user is no longer invited', () => {
    expect(answerInvitation(ics, occurrences(ics)[0], 'carol@example.org', 'ACCEPTED')).toBeUndefined();
  });
});
