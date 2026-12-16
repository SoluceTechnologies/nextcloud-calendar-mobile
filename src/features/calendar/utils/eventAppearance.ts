import type { Attendee, CalendarEvent } from '@/types';

export interface EventAppearance {
  struck: boolean;
  tentative: boolean;
  outlined: boolean;
}

export function ownAttendeeOf(event: CalendarEvent, ownAddress: string | undefined): Attendee | undefined {
  if (!ownAddress || event.attendees.length === 0) return undefined;
  if (event.organizerEmail?.toLowerCase() === ownAddress) return undefined;
  return event.attendees.find((attendee) => attendee.email.toLowerCase() === ownAddress);
}

function ownParticipationStatus(event: CalendarEvent, ownAddress: string | undefined): string | undefined {
  const ownAttendee = ownAttendeeOf(event, ownAddress);
  if (!ownAttendee) return undefined;
  return (ownAttendee.partstat ?? 'needs-action').toLowerCase();
}

export function eventAppearance(event: CalendarEvent, ownAddress: string | undefined): EventAppearance {
  const participation = ownParticipationStatus(event, ownAddress);
  return {
    struck: event.status === 'cancelled' || participation === 'declined',
    tentative: event.status === 'tentative' || participation === 'tentative',
    outlined: participation === 'needs-action' || participation === 'declined',
  };
}

export function isPastEvent(event: Pick<CalendarEvent, 'dtend' | 'allDay'>, now: number): boolean {
  if (!event.allDay) return event.dtend.getTime() <= now;
  const last = event.dtend;
  return new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1).getTime() <= now;
}
