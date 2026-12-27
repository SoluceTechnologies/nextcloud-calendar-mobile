import type { CalendarEvent } from '@/types';

export function occurrenceSlot(event: Pick<CalendarEvent, 'recurrenceId' | 'dtstart'>): Date {
  return event.recurrenceId ?? event.dtstart;
}

export function isDetachedOccurrence(event: Pick<CalendarEvent, 'recurrenceId' | 'isRecurring'>): boolean {
  return !!event.recurrenceId && !event.isRecurring;
}
