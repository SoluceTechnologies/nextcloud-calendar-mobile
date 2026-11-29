import type { CalendarEvent } from '@/types';

export const AGENDA_PAST_DAYS = 730;
export const AGENDA_FUTURE_DAYS = 730;
export const AGENDA_QUERY_RADIUS_DAYS = 120;

export interface AgendaSection {
  key: string;
  date: Date;
  data: CalendarEvent[];
}

export function agendaRowKey(dayKey: string, e: CalendarEvent): string {
  return `i-${dayKey}-${e.calendarId}-${e.uid}-${e.dtstart.getTime()}`;
}

function pad2(n: number): string {
  return n < 10 ? '0' + n : String(n);
}

function localMidnightTs(input: Date | number): number {
  const d = new Date(input);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function keyOfTs(ts: number): string {
  const d = new Date(ts);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function compareAgendaEvents(a: CalendarEvent, b: CalendarEvent): number {
  if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
  return a.dtstart.getTime() - b.dtstart.getTime();
}

export function buildAgendaSections(
  events: CalendarEvent[],
  startDay: Date,
  endDay: Date,
): AgendaSection[] {
  const startTs = localMidnightTs(startDay);
  const endTs = localMidnightTs(endDay);

  const result: AgendaSection[] = [];
  const sectionByKey = new Map<string, AgendaSection>();
  const dayCursor = new Date(startTs);
  while (dayCursor.getTime() <= endTs) {
    const ts = dayCursor.getTime();
    const key = keyOfTs(ts);
    const section: AgendaSection = { key, date: new Date(ts), data: [] };
    result.push(section);
    sectionByKey.set(key, section);
    dayCursor.setDate(dayCursor.getDate() + 1);
  }

  const seen = new Set<string>();
  const eventDay = new Date(0);
  for (const e of events) {
    const lastCoveredTs = Math.min(localMidnightTs(e.dtend), endTs);
    eventDay.setTime(Math.max(localMidnightTs(e.dtstart), startTs));
    while (eventDay.getTime() <= lastCoveredTs) {
      const key = keyOfTs(eventDay.getTime());
      const section = sectionByKey.get(key);
      if (section) {
        const dedupeKey = agendaRowKey(key, e);
        if (!seen.has(dedupeKey)) {
          seen.add(dedupeKey);
          section.data.push(e);
        }
      }
      eventDay.setDate(eventDay.getDate() + 1);
    }
  }

  for (const section of result) {
    if (section.data.length > 1) section.data.sort(compareAgendaEvents);
  }
  return result;
}
