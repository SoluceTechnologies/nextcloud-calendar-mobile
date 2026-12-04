import { eventUnchanged, phantomAttendeeDiffs, writeEvent } from '../../src/database/sync';
import type { CalendarEvent } from '../../src/types';
import type Event from '../../src/database/models/Event';

const baseEvent: CalendarEvent = {
    uid: 'u1',
    href: 'https://cloud.example.com/cal/u1.ics',
    accountId: 'acc-1',
    calendarId: 'cal-1',
    summary: 'Meeting',
    dtstart: new Date('2026-01-10T10:00:00Z'),
    dtend: new Date('2026-01-10T11:00:00Z'),
    allDay: false,
    isRecurring: false,
    color: '#1976d2',
    attendees: [
        { email: 'a@x.com', extraParams: { CN: 'Alice', ROLE: 'REQ-PARTICIPANT' } } as never,
    ],
};

function rowFrom(ev: CalendarEvent): Event {
    const row: Record<string, unknown> = {};
    writeEvent(row as unknown as Event, ev);
    return row as unknown as Event;
}

describe('phantom attendee diff instrumentation (E4-4)', () => {
    beforeEach(() => {
        phantomAttendeeDiffs.reset();
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        (console.warn as jest.Mock).mockClear();
    });

    it('unchanged when serialisation matches exactly — no count', () => {
        const row = rowFrom(baseEvent);
        expect(eventUnchanged(row, baseEvent)).toBe(true);
        expect(phantomAttendeeDiffs.count).toBe(0);
    });

    it('counts a key-order-only attendee diff as phantom — behaviour unchanged', () => {
        // stored with keys in one order; server round-trip yields the other order
        const row = rowFrom(baseEvent);
        const reordered: CalendarEvent = {
            ...baseEvent,
            attendees: [
                { email: 'a@x.com', extraParams: { ROLE: 'REQ-PARTICIPANT', CN: 'Alice' } } as never,
            ],
        };
        // key insertion order differs → raw serialisation differs → still a diff (behaviour unchanged)…
        expect(eventUnchanged(row, reordered)).toBe(false);
        // …but the instrumentation recognised it as pure serialisation noise
        expect(phantomAttendeeDiffs.count).toBe(1);
        expect(console.warn).toHaveBeenCalledWith(
            expect.stringContaining('phantom attendee diff'),
        );
    });

    it('does not count a real attendee content diff', () => {
        const row = rowFrom(baseEvent);
        const changed: CalendarEvent = {
            ...baseEvent,
            attendees: [{ email: 'b@x.com', extraParams: { CN: 'Bob' } } as never],
        };
        expect(eventUnchanged(row, changed)).toBe(false);
        expect(phantomAttendeeDiffs.count).toBe(0);
    });

    it('does not count when another field is the actual difference', () => {
        const row = rowFrom(baseEvent);
        const changed: CalendarEvent = {
            ...baseEvent,
            summary: 'Different summary',
            attendees: [
                { email: 'a@x.com', extraParams: { ROLE: 'REQ-PARTICIPANT', CN: 'Alice' } } as never,
            ],
        };
        expect(eventUnchanged(row, changed)).toBe(false);
        expect(phantomAttendeeDiffs.count).toBe(0);
    });

    it('survives corrupted stored JSON without counting or throwing', () => {
        const row = rowFrom(baseEvent);
        (row as unknown as Record<string, unknown>).attendees = '{not json';
        expect(eventUnchanged(row, { ...baseEvent })).toBe(false);
        expect(phantomAttendeeDiffs.count).toBe(0);
    });

    it('never logs feed URLs that may carry access tokens', () => {
        const tokened: CalendarEvent = {
            ...baseEvent,
            href: 'https://feed.example.com/private.ics?token=deadbeefsecret',
            attendees: [
                { email: 'a@x.com', extraParams: { ROLE: 'REQ-PARTICIPANT', CN: 'Alice' } } as never,
            ],
        };
        const row = rowFrom({ ...baseEvent, href: tokened.href });
        eventUnchanged(row, tokened);
        const logged = (console.warn as jest.Mock).mock.calls.map((c) => String(c[0])).join('\n');
        expect(logged).not.toContain('deadbeefsecret');
        expect(logged).not.toContain('feed.example.com');
    });

    it('caps the warning log but keeps counting', () => {
        const row = rowFrom(baseEvent);
        const reordered: CalendarEvent = {
            ...baseEvent,
            attendees: [
                { email: 'a@x.com', extraParams: { ROLE: 'REQ-PARTICIPANT', CN: 'Alice' } } as never,
            ],
        };
        for (let i = 0; i < 8; i++) eventUnchanged(row, reordered);
        expect(phantomAttendeeDiffs.count).toBe(8);
        expect((console.warn as jest.Mock).mock.calls.length).toBe(5);
    });
});
