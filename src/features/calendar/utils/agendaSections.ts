import type { CalendarEvent } from '@/types';

export const AGENDA_PAST_DAYS = 730;
export const AGENDA_FUTURE_DAYS = 730;
export const AGENDA_INITIAL_PAST_DAYS = 30;
export const AGENDA_INITIAL_FUTURE_DAYS = 60;

export interface AgendaRange {
  start: Date;
  end: Date;
}

export function agendaRangeFromToday(pastDays: number, futureDays: number, now: Date = new Date()): AgendaRange {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - pastDays);
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  end.setDate(end.getDate() + futureDays);
  return { start, end };
}

export interface AgendaSection {
  key: string;
  date: Date;
  data: CalendarEvent[];
}

export function agendaRowKey(dayKey: string, e: CalendarEvent): string {
  return `i-${dayKey}-${e.calendarId}-${e.uid}-${e.dtstart.getTime()}`;
}

function padTwoDigits(value: number): string {
  return value < 10 ? '0' + value : String(value);
}

function localMidnightTimestamp(input: Date | number): number {
  const date = new Date(input);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function dayKeyOfTimestamp(timestamp: number): string {
  const date = new Date(timestamp);
  return date.getFullYear() + '-' + padTwoDigits(date.getMonth() + 1) + '-' + padTwoDigits(date.getDate());
}

function compareAgendaEvents(first: CalendarEvent, second: CalendarEvent): number {
  if (first.allDay !== second.allDay) return first.allDay ? -1 : 1;
  return first.dtstart.getTime() - second.dtstart.getTime();
}

export function buildAgendaSections(
  events: CalendarEvent[],
  startDay: Date,
  endDay: Date,
): AgendaSection[] {
  const startTimestamp = localMidnightTimestamp(startDay);
  const endTimestamp = localMidnightTimestamp(endDay);

  const result: AgendaSection[] = [];
  const sectionByKey = new Map<string, AgendaSection>();
  const dayCursor = new Date(startTimestamp);
  while (dayCursor.getTime() <= endTimestamp) {
    const dayTimestamp = dayCursor.getTime();
    const key = dayKeyOfTimestamp(dayTimestamp);
    const section: AgendaSection = { key, date: new Date(dayTimestamp), data: [] };
    result.push(section);
    sectionByKey.set(key, section);
    dayCursor.setDate(dayCursor.getDate() + 1);
  }

  const seen = new Set<string>();
  const eventDay = new Date(0);
  for (const event of events) {
    const lastCoveredTimestamp = Math.min(localMidnightTimestamp(event.dtend), endTimestamp);
    eventDay.setTime(Math.max(localMidnightTimestamp(event.dtstart), startTimestamp));
    while (eventDay.getTime() <= lastCoveredTimestamp) {
      const key = dayKeyOfTimestamp(eventDay.getTime());
      const section = sectionByKey.get(key);
      if (section) {
        const dedupeKey = agendaRowKey(key, event);
        if (!seen.has(dedupeKey)) {
          seen.add(dedupeKey);
          section.data.push(event);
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
