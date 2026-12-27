import dayjs from 'dayjs';

import { parseIcsObjects } from '@/utils/caldav-parse';
import type { CalendarEvent, RecurrenceEditScope } from '@/types';

const sameText = (local?: string, remote?: string) =>
  (local ?? '').replace(/\r\n/g, '\n').trim() === (remote ?? '').replace(/\r\n/g, '\n').trim();

const sameSecond = (local: Date, remote: Date) =>
  Math.floor(local.getTime() / 1000) === Math.floor(remote.getTime() / 1000);

const partstatOf = (partstat?: string) => (partstat ?? 'needs-action').toLowerCase();

const sameAlarms = (local: number[] = [], remote: number[] = []) =>
  local.length === remote.length && local.every((minutes) => remote.includes(minutes));

function guestAnswers(event: CalendarEvent): string {
  const organizer = event.organizerEmail?.toLowerCase();
  return event.attendees
    .filter(({ email }) => email && email.toLowerCase() !== organizer)
    .map(({ email, partstat }) => `${email.toLowerCase()} ${partstatOf(partstat)}`)
    .sort()
    .join('\n');
}

export function serverVersionOf(
  event: CalendarEvent,
  ics: string,
  scope: RecurrenceEditScope,
): CalendarEvent | undefined {
  const [first, last] = event.dtstart < event.dtend ? [event.dtstart, event.dtend] : [event.dtend, event.dtstart];
  const candidates = parseIcsObjects(
    [{ ics, href: event.href }],
    { calendarId: event.calendarId, accountId: event.accountId, color: event.color },
    dayjs(first).subtract(2, 'day').toDate(),
    dayjs(last).add(2, 'day').toDate(),
  );
  return candidates.find((candidate) => candidate.uid === event.uid)
    ?? candidates.find((candidate) => scope === 'all' && event.isRecurring && sameSecond(event.dtstart, candidate.dtstart));
}

export function sameVersion(event: CalendarEvent, serverEvent: CalendarEvent): boolean {
  return sameText(event.summary, serverEvent.summary)
    && sameText(event.description, serverEvent.description)
    && sameText(event.location, serverEvent.location)
    && sameSecond(event.dtstart, serverEvent.dtstart)
    && sameSecond(event.dtend, serverEvent.dtend)
    && event.allDay === serverEvent.allDay
    && (event.rrule ?? '') === (serverEvent.rrule ?? '')
    && (event.status ?? 'confirmed') === (serverEvent.status ?? 'confirmed')
    && (event.transp ?? 'opaque') === (serverEvent.transp ?? 'opaque')
    && sameAlarms(event.alarms, serverEvent.alarms)
    && guestAnswers(event) === guestAnswers(serverEvent);
}
