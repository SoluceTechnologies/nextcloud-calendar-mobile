import { eventAppearance, isPastEvent } from '@/features/calendar/utils/eventAppearance';
import type { Attendee, CalendarEvent } from '@/types';

const ownAddress = 'me@example.com';

function makeEvent(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    uid: 'meeting',
    href: '/calendars/me/personal/meeting.ics',
    calendarId: 'personal',
    accountId: 'account',
    summary: 'Meeting',
    dtstart: new Date('2026-12-04T09:00:00Z'),
    dtend: new Date('2026-12-04T10:00:00Z'),
    allDay: false,
    color: '#0082C9',
    attendees: [],
    isRecurring: false,
    ...overrides,
  } as CalendarEvent;
}

function invitedAs(partstat: string | undefined): CalendarEvent {
  const ownAttendee: Attendee = { email: 'Me@Example.com', partstat };
  return makeEvent({ organizerEmail: 'boss@example.com', attendees: [{ email: 'boss@example.com' }, ownAttendee] });
}

describe('eventAppearance', () => {
  it('leaves a confirmed event of my own untouched', () => {
    expect(eventAppearance(makeEvent(), ownAddress)).toEqual({ struck: false, tentative: false, outlined: false });
  });

  it('strikes a cancelled event', () => {
    expect(eventAppearance(makeEvent({ status: 'cancelled' }), ownAddress).struck).toBe(true);
  });

  it('hatches a tentative event', () => {
    expect(eventAppearance(makeEvent({ status: 'tentative' }), ownAddress).tentative).toBe(true);
  });

  it('outlines an invitation awaiting my answer, with or without PARTSTAT', () => {
    expect(eventAppearance(invitedAs('NEEDS-ACTION'), ownAddress)).toEqual({ struck: false, tentative: false, outlined: true });
    expect(eventAppearance(invitedAs(undefined), ownAddress).outlined).toBe(true);
  });

  it('hatches an invitation I answered as tentative', () => {
    expect(eventAppearance(invitedAs('TENTATIVE'), ownAddress)).toEqual({ struck: false, tentative: true, outlined: false });
  });

  it('outlines and strikes an invitation I declined', () => {
    expect(eventAppearance(invitedAs('DECLINED'), ownAddress)).toEqual({ struck: true, tentative: false, outlined: true });
  });

  it('shows an accepted invitation normally', () => {
    expect(eventAppearance(invitedAs('ACCEPTED'), ownAddress)).toEqual({ struck: false, tentative: false, outlined: false });
  });

  it('ignores my own attendee entry on events I organise', () => {
    const event = makeEvent({ organizerEmail: 'me@example.com', attendees: [{ email: 'me@example.com', partstat: 'NEEDS-ACTION' }] });
    expect(eventAppearance(event, ownAddress).outlined).toBe(false);
  });

  it('does not guess without an own address', () => {
    expect(eventAppearance(invitedAs('NEEDS-ACTION'), undefined).outlined).toBe(false);
  });
});

describe('isPastEvent', () => {
  it('is past once the event has ended', () => {
    const event = makeEvent();
    expect(isPastEvent(event, new Date('2026-12-04T09:30:00Z').getTime())).toBe(false);
    expect(isPastEvent(event, new Date('2026-12-04T10:00:00Z').getTime())).toBe(true);
  });

  it('is not past while an all-day event is still running', () => {
    const event = makeEvent({
      allDay: true,
      dtstart: new Date(2026, 11, 16),
      dtend: new Date(2026, 11, 16),
    });
    expect(isPastEvent(event, new Date(2026, 11, 16, 12, 0).getTime())).toBe(false);
    expect(isPastEvent(event, new Date(2026, 11, 16, 23, 59).getTime())).toBe(false);
  });

  it('is past the morning after the last all-day', () => {
    const event = makeEvent({
      allDay: true,
      dtstart: new Date(2026, 11, 14),
      dtend: new Date(2026, 11, 16),
    });
    expect(isPastEvent(event, new Date(2026, 11, 16, 12, 0).getTime())).toBe(false);
    expect(isPastEvent(event, new Date(2026, 11, 17, 0, 0).getTime())).toBe(true);
    expect(isPastEvent(event, new Date(2026, 11, 17, 9, 0).getTime())).toBe(true);
  });
});
