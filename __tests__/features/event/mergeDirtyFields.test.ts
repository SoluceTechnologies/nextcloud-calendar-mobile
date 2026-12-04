import { mergeDirtyFields } from '../../../src/features/event/utils/mergeDirtyFields';
import type { CalendarEvent, CreateEventInput } from '../../../src/types';

const snapshot = {
  uid: 'evt-1',
  summary: 'Original title',
  location: 'Room A',
  description: 'Original description',
  allDay: false,
  dtstart: new Date('2026-03-10T10:00:00Z'),
  dtend: new Date('2026-03-10T11:00:00Z'),
  attendees: [{ email: 'a@x.test', name: 'A' }],
  alarms: [{ trigger: '-PT15M' }],
} as unknown as CalendarEvent;

function formInput(overrides: Partial<CreateEventInput> = {}): CreateEventInput {
  // What the form submits when the user only retypes the title:
  // every other field carries the snapshot value.
  return {
    summary: 'Original title',
    location: 'Room A',
    description: 'Original description',
    allDay: false,
    dtstart: new Date('2026-03-10T10:00:00Z'),
    dtend: new Date('2026-03-10T11:00:00Z'),
    attendees: [{ email: 'a@x.test', name: 'A' }],
    alarms: [{ trigger: '-PT15M' }],
    calendarId: 'cal-1',
    ...overrides,
  } as unknown as CreateEventInput;
}

describe('mergeDirtyFields', () => {
  it('preserves both edits when two clients change different fields', () => {
    // Maya edits the title; another client edits the location on the server.
    const input = formInput({ summary: 'Maya title' });
    const server = { ...snapshot, location: 'Room B — moved by other client' } as CalendarEvent;

    const merged = mergeDirtyFields(input, snapshot, server);

    expect(merged.summary).toBe('Maya title'); // her edit wins
    expect(merged.location).toBe('Room B — moved by other client'); // untouched: server wins
  });

  it('keeps every dirty field from the draft', () => {
    const input = formInput({ summary: 'New', location: 'New room', description: 'New desc' });
    const server = { ...snapshot, summary: 'Server title', location: 'Server room' } as CalendarEvent;

    const merged = mergeDirtyFields(input, snapshot, server);

    expect(merged.summary).toBe('New');
    expect(merged.location).toBe('New room');
    expect(merged.description).toBe('New desc');
  });

  it('adopts server values for fields the form never carried', () => {
    const input = formInput({ summary: 'Maya title' });
    delete (input as Record<string, unknown>).attendees;
    const serverAttendees = [{ email: 'b@x.test', name: 'B' }];
    const server = { ...snapshot, attendees: serverAttendees } as unknown as CalendarEvent;

    const merged = mergeDirtyFields(input, snapshot, server);

    expect(merged.attendees).toEqual(serverAttendees);
  });

  it('treats a cleared field as a user edit, not as untouched', () => {
    // User erased the location — empty string differs from the snapshot and
    // must win over the server value.
    const input = formInput({ location: '' });
    const server = { ...snapshot, location: 'Server room' } as CalendarEvent;

    const merged = mergeDirtyFields(input, snapshot, server);

    expect(merged.location).toBe('');
  });

  it('converges dates to the server when the user did not move the event', () => {
    const input = formInput({ summary: 'Maya title' });
    const server = {
      ...snapshot,
      dtstart: new Date('2026-03-10T14:00:00Z'),
      dtend: new Date('2026-03-10T15:00:00Z'),
    } as CalendarEvent;

    const merged = mergeDirtyFields(input, snapshot, server);

    expect((merged.dtstart as Date).toISOString()).toBe('2026-03-10T14:00:00.000Z');
  });
});
