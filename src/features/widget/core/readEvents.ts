import { Q } from '@nozbe/watermelondb';

import type { CalendarEvent } from '@/types';
import { database } from '@/database';
import Calendar from '@/database/models/Calendar';
import Event from '@/database/models/Event';
import { mapEventToShared } from '@/database/mappers/event';
import { useAccountStore } from '@/stores/accountStore';
import { useCalendarStore } from '@/stores/calendarStore';
import { normalizeEvents } from '@/utils/normalizeEvent';

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function endOfDayAfter(d: Date, days: number): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days + 1).getTime();
}

function isShownOnWidgets(event: CalendarEvent, excludedCalendarIds: string[], showCompletedTasks: boolean): boolean {
  return !excludedCalendarIds.includes(event.calendarId) && (showCompletedTasks || !event.isTask || !event.taskCompleted);
}

function eventsInRangeQuery(accountId: string, rangeStart: number, rangeEnd: number) {
  return database
    .get<Event>('events')
    .query(
      Q.where('account_id', accountId),
      Q.where('start', Q.lt(rangeEnd)),
      Q.where('end', Q.gte(rangeStart)),
    );
}

export async function readUpcomingEvents(days: number, now: Date = new Date()): Promise<CalendarEvent[]> {
  const accountId = useAccountStore.getState().activeAccountId;
  if (!accountId) return [];

  const { hiddenCalendarIds, showCompletedTasks } = useCalendarStore.getState();
  const rows = await eventsInRangeQuery(accountId, startOfDay(now), endOfDayAfter(now, days)).fetch();

  return normalizeEvents(
    rows
      .map(mapEventToShared)
      .filter((event) => isShownOnWidgets(event, hiddenCalendarIds, showCompletedTasks)),
  );
}

export async function readWidgetEvents(rangeStart: Date, rangeEnd: Date): Promise<CalendarEvent[]> {
  const accountId = useAccountStore.getState().activeAccountId;
  if (!accountId) return [];

  const { hiddenCalendarIds, widgetDisabledCalendarIds, showCompletedTasks } = useCalendarStore.getState();
  const excludedCalendarIds = [...hiddenCalendarIds, ...widgetDisabledCalendarIds];
  const rows = await eventsInRangeQuery(accountId, rangeStart.getTime(), rangeEnd.getTime()).fetch();

  return normalizeEvents(
    rows
      .map(mapEventToShared)
      .filter((event) => isShownOnWidgets(event, excludedCalendarIds, showCompletedTasks)),
  );
}

export async function readContactBirthdayCalendarIds(): Promise<Set<string>> {
  const accountId = useAccountStore.getState().activeAccountId;
  if (!accountId) return new Set();

  const rows = await database
    .get<Calendar>('calendars')
    .query(Q.where('account_id', accountId))
    .fetch();

  return new Set(
    rows
      .filter((calendar) =>
        [calendar.remoteId, calendar.slug, calendar.url]
          .filter(Boolean)
          .some((value) => value.toLowerCase().includes('contact_birthdays')),
      )
      .map((calendar) => calendar.remoteId),
  );
}

export function observeTodayEventsQuery(accountId: string, now: Date = new Date()) {
  return eventsInRangeQuery(accountId, startOfDay(now), endOfDayAfter(now, 0));
}

export function observeAgendaEventsQuery(accountId: string, days: number, now: Date = new Date()) {
  return eventsInRangeQuery(accountId, startOfDay(now), endOfDayAfter(now, days));
}

export function observeAccountEventsQuery(accountId: string) {
  return database
    .get<Event>('events')
    .query(Q.where('account_id', accountId));
}

export function observeMonthWidgetEventsQuery(accountId: string, now: Date = new Date()) {
  const pad = 45 * 86_400_000;
  return eventsInRangeQuery(accountId, startOfDay(now) - pad, endOfDayAfter(now, 45));
}
