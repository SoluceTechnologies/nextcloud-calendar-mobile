import { Q } from '@nozbe/watermelondb';
import { useEffect, useRef, useState } from 'react';

import type { CalendarEvent } from '@/types';

import { useDatabase } from './DatabaseProvider';
import { mapEventToShared, mapSearchRowToShared, type EventSearchRow } from './mappers/event';
import { EVENT_OBSERVED_COLUMNS } from './observedColumns';
import Event from './models/Event';

const SEARCH_COLUMNS = [
  'uid',
  'href',
  'calendar_id',
  'summary',
  'description',
  'location',
  'start',
  'end',
  'all_day',
  'color',
  'event_color',
  'attendees',
  'is_recurring',
];

export const EVENT_SEARCH_SQL =
  `SELECT ${SEARCH_COLUMNS.map((column) => `"${column}"`).join(', ')} FROM "events" ` +
  `WHERE "account_id" = ? AND "_status" IS NOT 'deleted' ORDER BY "start"`;

const NO_EVENTS: CalendarEvent[] = [];

function rowKey(r: Event): string {
  return JSON.stringify([
    r.accountId,
    r.calendarId,
    r.uid,
    r.href,
    r.summary,
    r.description ?? null,
    r.location ?? null,
    r.start,
    r.end,
    !!r.allDay,
    r.color,
    r.attendees ?? null,
    r.organizerEmail ?? null,
    r.talkUrl ?? null,
    r.geo ?? null,
    !!r.isRecurring,
    r.rrule ?? null,
    r.recurrenceId ?? null,
    r.alarmMinutes ?? null,
    r.alarms ?? null,
    !!r.isTask,
    r.transp ?? null,
    r.status ?? null,
    r.eventColor ?? null,
    r.taskStatus ?? null,
    r.taskCompletedAt ?? null,
    r.taskPercent ?? null,
    r.attachments ?? null,
  ]);
}

function eventsFingerprint(rows: Event[]): string {
  if (rows.length === 0) return '';
  const keys = new Array<string>(rows.length);
  for (let i = 0; i < rows.length; i++) {
    keys[i] = rowKey(rows[i]);
  }
  keys.sort();
  return keys.join('\0');
}

export function useEventsForRange(accountId: string, start: Date, end: Date, refresh = 0) {
  const database = useDatabase();
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const fingerprintRef = useRef<string>('');

  useEffect(() => {
    const query = database.get<Event>('events').query(
      Q.where('account_id', accountId),
      Q.where('start', Q.lt(end.getTime())),
      Q.where('end', Q.gte(start.getTime())),
    );
    const subscription = query.observeWithColumns(EVENT_OBSERVED_COLUMNS).subscribe((rows) => {
      const fingerprint = eventsFingerprint(rows);
      if (fingerprint === fingerprintRef.current) {
        return;
      }
      fingerprintRef.current = fingerprint;
      const next = rows
        .map(mapEventToShared)
        .sort((a, b) => a.dtstart.getTime() - b.dtstart.getTime());
      setEvents(next);
    });
    return () => subscription.unsubscribe();
  }, [accountId, start, end, database, refresh]);

  return events;
}

export function useEventsForSearch(accountId: string | null): CalendarEvent[] {
  const database = useDatabase();
  const [events, setEvents] = useState<CalendarEvent[]>(NO_EVENTS);

  useEffect(() => {
    if (!accountId) {
      setEvents(NO_EVENTS);
      return;
    }
    const query = database.get<Event>('events').query(Q.unsafeSqlQuery(EVENT_SEARCH_SQL, [accountId]));
    let latestFetch = 0;
    let disposed = false;
    const subscription = database.withChangesForTables(['events']).subscribe(() => {
      const fetchNumber = ++latestFetch;
      void query.unsafeFetchRaw().then((rows: EventSearchRow[]) => {
        if (disposed || fetchNumber !== latestFetch) return;
        setEvents(rows.map((row) => mapSearchRowToShared(row, accountId)));
      });
    });
    return () => {
      disposed = true;
      subscription.unsubscribe();
    };
  }, [accountId, database]);

  return events;
}
