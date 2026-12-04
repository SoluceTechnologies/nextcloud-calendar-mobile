import { serializeAttendees } from '../../src/database/sync';

// eventUnchanged is exercised through its attendees comparison only; build the
// minimal row/event pair around it.
import { eventUnchanged } from '../../src/database/sync';

function baseEvent(attendees: unknown[]): any {
  return {
    accountId: 'a', calendarId: 'c', uid: 'u', href: '/h.ics',
    summary: 's', dtstart: new Date(1000), dtend: new Date(2000),
    allDay: false, isRecurring: false, attendees,
  } as any;
}

function baseRow(attendeesJson: string, ev: any): any {
  return {
    start: 1000, end: 2000, summary: 's', allDay: false,
    calendarId: 'c', href: '/h.ics', isTask: false,
    attendees: attendeesJson,
  } as any;
}

describe('canonical attendee serialization (E4-4 final fix)', () => {
  const attendeeA = { email: 'a@x.org', name: 'A', partstat: 'ACCEPTED' };
  const attendeeB = { email: 'b@x.org', name: 'B', partstat: 'NEEDS-ACTION' };

  it('serializes identically regardless of key order', () => {
    const reordered = { partstat: 'ACCEPTED', name: 'A', email: 'a@x.org' };
    expect(serializeAttendees([attendeeA as any])).toBe(serializeAttendees([reordered as any]));
  });

  it('serializes identically regardless of array order', () => {
    expect(serializeAttendees([attendeeA as any, attendeeB as any]))
      .toBe(serializeAttendees([attendeeB as any, attendeeA as any]));
  });

  it('differs when content actually differs', () => {
    const changed = { ...attendeeA, partstat: 'DECLINED' };
    expect(serializeAttendees([attendeeA as any])).not.toBe(serializeAttendees([changed as any]));
  });

  it('eventUnchanged ignores key-order-only differences', () => {
    const ev = baseEvent([attendeeA]);
    const row = baseRow(JSON.stringify([{ partstat: 'ACCEPTED', name: 'A', email: 'a@x.org' }]), ev);
    expect(eventUnchanged(row, ev)).toBe(true);
  });

  it('eventUnchanged ignores array-order-only differences', () => {
    const ev = baseEvent([attendeeA, attendeeB]);
    const row = baseRow(JSON.stringify([attendeeB, attendeeA]), ev);
    expect(eventUnchanged(row, ev)).toBe(true);
  });

  it('legacy non-canonical rows do not produce a rewrite wave', () => {
    const ev = baseEvent([attendeeA, attendeeB]);
    // row written by the pre-fix serializer: original key/array order preserved
    const row = baseRow(JSON.stringify([attendeeB, attendeeA]), ev);
    expect(eventUnchanged(row, ev)).toBe(true);
  });

  it('eventUnchanged still detects real attendee changes', () => {
    const ev = baseEvent([{ ...attendeeA, partstat: 'DECLINED' }]);
    const row = baseRow(JSON.stringify([attendeeA]), ev);
    expect(eventUnchanged(row, ev)).toBe(false);
  });
});
