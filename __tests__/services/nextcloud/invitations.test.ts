import { parseInvitation, fetchInvitations, respondToInvitation, updateAttendeeStatus } from '@/services/nextcloud/invitations';
import type { Account, CalendarEvent, CalendarMeta } from '@/types';

const account: Account = {
  id: 'acc-1',
  displayName: 'Bob',
  baseUrl: 'https://cloud.example.com',
  username: 'bob',
  appPassword: 'xxxx',
  davUserId: 'bob',
  email: 'bob@example.com',
};

const targetCalendar: CalendarMeta = {
  id: 'https://cloud.example.com/remote.php/dav/calendars/bob/personal/',
  accountId: 'acc-1',
  displayName: 'Personal',
  color: '#1976d2',
  ctag: '1',
  url: 'https://cloud.example.com/remote.php/dav/calendars/bob/personal/',
  slug: 'personal',
};

const workCalendar: CalendarMeta = {
  id: 'https://cloud.example.com/remote.php/dav/calendars/bob/work/',
  accountId: 'acc-1',
  displayName: 'Work',
  color: '#388e3c',
  ctag: '1',
  url: 'https://cloud.example.com/remote.php/dav/calendars/bob/work/',
  slug: 'work',
};

const mockFetch = jest.fn();
globalThis.fetch = mockFetch as unknown as typeof fetch;

beforeEach(() => {
  jest.clearAllMocks();
});

function makeInvitationIcs(extra: string = ''): string {
  return `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nUID:invite-001\r\nDTSTAMP:20260827T120000Z\r\nSEQUENCE:0\r\nDTSTART;TZID=Europe/Paris:20260828T140000\r\nDTEND;TZID=Europe/Paris:20260828T150000\r\nSUMMARY:Team meeting\r\nORGANIZER;CN=Alice:mailto:alice@example.com\r\nATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;RSVP=TRUE;PARTSTAT=NEEDS-ACTION;CN=Bob:mailto:bob@example.com\r\n${extra}END:VEVENT\r\nEND:VCALENDAR`;
}

function makeCalendarEventIcs(extra: string = ''): string {
  return `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\nBEGIN:VEVENT\r\nUID:invite-001\r\nDTSTAMP:20260827T120000Z\r\nSEQUENCE:1\r\nDTSTART;TZID=Europe/Paris:20260828T140000\r\nDTEND;TZID=Europe/Paris:20260828T150000\r\nSUMMARY:Team meeting\r\nORGANIZER;CN=Alice:mailto:alice@example.com\r\nATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;RSVP=FALSE;PARTSTAT=ACCEPTED;CN=Bob:mailto:bob@example.com\r\n${extra}END:VEVENT\r\nEND:VCALENDAR`;
}

const existingEvent: CalendarEvent = {
  uid: 'invite-001',
  href: 'https://cloud.example.com/remote.php/dav/calendars/bob/personal/invite-001.ics',
  calendarId: targetCalendar.id,
  accountId: account.id,
  summary: 'Team meeting',
  dtstart: new Date('2026-08-28T12:00:00.000Z'),
  dtend: new Date('2026-08-28T13:00:00.000Z'),
  allDay: false,
  color: targetCalendar.color,
  attendees: [{ email: 'bob@example.com', displayName: 'Bob', partstat: 'accepted' }],
  organizerEmail: 'alice@example.com',
  isRecurring: false,
};

function multistatusWithEvent(href: string, ics: string, etag?: string): string {
  return `<d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav">
  <d:response>
    <d:href>${href}</d:href>
    <d:propstat>
      <d:prop>
        ${etag ? `<d:getetag>${etag}</d:getetag>` : ''}
        <cal:calendar-data>${ics}</cal:calendar-data>
      </d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
  </d:response>
</d:multistatus>`;
}

const emptyMultistatus = '<d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav"></d:multistatus>';

function makeInvitation() {
  return parseInvitation({
    ics: makeInvitationIcs(),
    href: 'https://cloud.example.com/remote.php/dav/calendars/bob/inbox/invite-001.ics',
  }, account)!;
}

describe('parseInvitation', () => {
  it('parses a REQUEST invitation and extracts the target attendee', () => {
    const invitation = makeInvitation();

    expect(invitation).toBeDefined();
    expect(invitation?.uid).toBe('invite-001');
    expect(invitation?.summary).toBe('Team meeting');
    expect(invitation?.organizerEmail).toBe('alice@example.com');
    expect(invitation?.organizerName).toBe('Alice');
    expect(invitation?.attendeeEmail).toBe('bob@example.com');
    expect(invitation?.attendeeDisplayName).toBe('Bob');
    expect(invitation?.partstat).toBe('needs-action');
    expect(invitation?.method).toBe('REQUEST');
    expect(invitation?.timezone).toBe('Europe/Paris');
    expect(invitation?.dtstart).toEqual(new Date('2026-08-28T12:00:00.000Z'));
    expect(invitation?.dtend).toEqual(new Date('2026-08-28T13:00:00.000Z'));
  });

  it('returns undefined for a non-REQUEST message with no pending attendee', () => {
    const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\nMETHOD:REPLY\r\nBEGIN:VEVENT\r\nUID:invite-001\r\nDTSTAMP:20260827T120000Z\r\nSEQUENCE:0\r\nDTSTART;TZID=Europe/Paris:20260828T140000\r\nDTEND;TZID=Europe/Paris:20260828T150000\r\nSUMMARY:Team meeting\r\nORGANIZER;CN=Alice:mailto:alice@example.com\r\nATTENDEE;PARTSTAT=ACCEPTED:mailto:bob@example.com\r\nEND:VEVENT\r\nEND:VCALENDAR`;

    const invitation = parseInvitation({ ics, href: 'https://cloud.example.com/inbox/x.ics' }, account);

    expect(invitation).toBeUndefined();
  });
});

describe('fetchInvitations', () => {
  it('issues a calendar-query REPORT on the inbox and returns invitations', async () => {
    const ics = makeInvitationIcs();
    const xml = `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav">
  <d:response>
    <d:href>/remote.php/dav/calendars/bob/inbox/invite-001.ics</d:href>
    <d:propstat>
      <d:prop>
        <cal:calendar-data>${ics}</cal:calendar-data>
      </d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
  </d:response>
</d:multistatus>`;
    mockFetch.mockResolvedValue({ status: 207, text: async () => xml });

    const invitations = await fetchInvitations(account);

    expect(invitations).toHaveLength(1);
    expect(invitations[0].uid).toBe('invite-001');
    expect(mockFetch).toHaveBeenCalledWith(
      'https://cloud.example.com/remote.php/dav/calendars/bob/inbox/',
      expect.objectContaining({
        method: 'REPORT',
        headers: expect.objectContaining({ Depth: '1' }),
      }),
    );
  });

  it('returns an empty array when the inbox is empty', async () => {
    mockFetch.mockResolvedValue({
      status: 207,
      text: async () => emptyMultistatus,
    });

    const invitations = await fetchInvitations(account);

    expect(invitations).toEqual([]);
  });
});

describe('respondToInvitation', () => {
  it('creates the accepted event in the target calendar with If-None-Match and DELETEs the inbox item', async () => {
    const invitation = makeInvitation();

    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 207, text: async () => emptyMultistatus }) // REPORT: no existing event
      .mockResolvedValueOnce({ ok: true, status: 201 }) // PUT create
      .mockResolvedValueOnce({ ok: true, status: 204 }); // DELETE inbox item

    await respondToInvitation(account, invitation, 'accepted', targetCalendar, [targetCalendar]);

    expect(mockFetch).toHaveBeenCalledTimes(3);
    const putCall = mockFetch.mock.calls[1];
    expect(putCall[0]).toBe('https://cloud.example.com/remote.php/dav/calendars/bob/personal/invite-001.ics');
    expect(putCall[1].method).toBe('PUT');
    expect(putCall[1].headers['If-None-Match']).toBe('*');
    const putBody = putCall[1].body as string;
    const unfolded = putBody.replace(/\r?\n[ \t]/g, '');
    expect(unfolded).toContain('PARTSTAT=ACCEPTED');
    expect(unfolded).not.toMatch(/^METHOD:/m);

    // No scheduling outbox POST — the server's iTIP broker delivers the REPLY itself.
    expect(mockFetch.mock.calls.some((c) => c[1].method === 'POST')).toBe(false);

    const deleteCall = mockFetch.mock.calls[2];
    expect(deleteCall[0]).toBe(invitation.href);
    expect(deleteCall[1].method).toBe('DELETE');
  });

  it('patches the current server copy when it exists, preserving content the inbox copy lacks', async () => {
    const invitation = makeInvitation();
    // The server copy carries a VALARM reminder the user added — the inbox copy does not.
    const serverIcs = makeCalendarEventIcs('BEGIN:VALARM\r\nTRIGGER:-PT15M\r\nACTION:DISPLAY\r\nEND:VALARM\r\n');
    const href = '/remote.php/dav/calendars/bob/personal/invite-001.ics';

    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 207, text: async () => multistatusWithEvent(href, serverIcs, '"etag-1"') })
      .mockResolvedValueOnce({ ok: true, status: 204 }) // PUT patch
      .mockResolvedValueOnce({ ok: true, status: 204 }); // DELETE inbox

    await respondToInvitation(account, invitation, 'accepted', targetCalendar, [targetCalendar]);

    expect(mockFetch).toHaveBeenCalledTimes(3);
    const putCall = mockFetch.mock.calls[1];
    expect(putCall[0]).toBe('https://cloud.example.com/remote.php/dav/calendars/bob/personal/invite-001.ics');
    expect(putCall[1].method).toBe('PUT');
    // Compare-and-swap: the copy's ETag guards the update against concurrent edits.
    expect(putCall[1].headers['If-Match']).toBe('"etag-1"');
    const unfolded = (putCall[1].body as string).replace(/\r?\n[ \t]/g, '');
    expect(unfolded).toContain('PARTSTAT=ACCEPTED');
    // Regression: the user's reminder must survive the reply — the inbox copy has none.
    expect(unfolded).toContain('BEGIN:VALARM');
    expect(unfolded).toContain('TRIGGER:-PT15M');
  });

  it('decline PATCHes PARTSTAT=DECLINED on the existing copy and removes the inbox item', async () => {
    const invitation = makeInvitation();
    const href = '/remote.php/dav/calendars/bob/personal/invite-001.ics';

    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 207, text: async () => multistatusWithEvent(href, makeCalendarEventIcs()) })
      .mockResolvedValueOnce({ ok: true, status: 204 }) // PUT DECLINED
      .mockResolvedValueOnce({ ok: true, status: 204 }); // DELETE inbox item

    await respondToInvitation(account, invitation, 'declined', targetCalendar, [targetCalendar]);

    const putCall = mockFetch.mock.calls[1];
    expect(putCall[1].method).toBe('PUT');
    const putBody = (putCall[1].body as string).replace(/\r?\n[ \t]/g, '');
    expect(putBody).toContain('PARTSTAT=DECLINED');
    expect(putBody).not.toMatch(/^METHOD:/m);

    // The event resource is kept (web parity) — only the inbox message is deleted.
    const deleteCall = mockFetch.mock.calls[2];
    expect(deleteCall[0]).toBe(invitation.href);
    expect(deleteCall[1].method).toBe('DELETE');
  });

  it('decline without an existing copy creates a declined copy — no outbox POST', async () => {
    const invitation = makeInvitation();

    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 207, text: async () => emptyMultistatus })
      .mockResolvedValueOnce({ ok: true, status: 201 }) // PUT create declined copy
      .mockResolvedValueOnce({ ok: true, status: 204 }); // DELETE inbox

    await respondToInvitation(account, invitation, 'declined', targetCalendar, [targetCalendar]);

    // The scheduling outbox rejects client REPLY posts: the reply goes through the
    // server-supported PUT path instead, uniformly for every response type.
    expect(mockFetch.mock.calls.some((c) => c[1].method === 'POST')).toBe(false);

    const putCall = mockFetch.mock.calls[1];
    expect(putCall[1].method).toBe('PUT');
    expect(putCall[1].headers['If-None-Match']).toBe('*');
    const unfolded = (putCall[1].body as string).replace(/\r?\n[ \t]/g, '');
    expect(unfolded).toContain('PARTSTAT=DECLINED');
  });

  it('rejects substring UID candidates and creates instead of overwriting an unrelated event', async () => {
    const invitation = makeInvitation();
    // SabreDAV text-match is substring containment: the query for invite-001 also returns
    // invite-001-copy. The candidate must NOT be selected for the update.
    const copyIcs = makeCalendarEventIcs().replace(/invite-001/g, 'invite-001-copy');
    const copyHref = '/remote.php/dav/calendars/bob/personal/invite-001-copy.ics';

    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 207, text: async () => multistatusWithEvent(copyHref, copyIcs) })
      .mockResolvedValueOnce({ ok: true, status: 201 }) // PUT create at the exact uid url
      .mockResolvedValueOnce({ ok: true, status: 204 }); // DELETE inbox

    await respondToInvitation(account, invitation, 'accepted', targetCalendar, [targetCalendar]);

    const putCall = mockFetch.mock.calls[1];
    expect(putCall[1].method).toBe('PUT');
    // Must create invite-001.ics — never overwrite invite-001-copy.ics.
    expect(putCall[0]).toBe('https://cloud.example.com/remote.php/dav/calendars/bob/personal/invite-001.ics');
    expect(putCall[1].headers['If-None-Match']).toBe('*');
  });

  it('finds the copy in another writable calendar instead of duplicating it in the target', async () => {
    const invitation = makeInvitation();
    const workHref = '/remote.php/dav/calendars/bob/work/invite-001.ics';

    mockFetch
      // personal: empty — work: has the copy (both REPORTs run in parallel)
      .mockResolvedValueOnce({ ok: true, status: 207, text: async () => emptyMultistatus })
      .mockResolvedValueOnce({ ok: true, status: 207, text: async () => multistatusWithEvent(workHref, makeCalendarEventIcs()) })
      .mockResolvedValueOnce({ ok: true, status: 204 }) // PUT patch on the work copy
      .mockResolvedValueOnce({ ok: true, status: 204 }); // DELETE inbox

    await respondToInvitation(account, invitation, 'accepted', targetCalendar, [targetCalendar, workCalendar]);

    const putCall = mockFetch.mock.calls[2];
    expect(putCall[0]).toBe('https://cloud.example.com/remote.php/dav/calendars/bob/work/invite-001.ics');
    expect(putCall[1].method).toBe('PUT');
    // No create in the target calendar — the existing copy is updated in place.
    expect(mockFetch.mock.calls.some(
      (c) => c[1].method === 'PUT' && c[0] === 'https://cloud.example.com/remote.php/dav/calendars/bob/personal/invite-001.ics',
    )).toBe(false);
  });

  it('retains the inbox message when the PUT fails', async () => {
    const invitation = makeInvitation();

    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 207, text: async () => emptyMultistatus })
      .mockResolvedValueOnce({ ok: false, status: 403, text: async () => 'forbidden' }); // PUT fails

    await expect(
      respondToInvitation(account, invitation, 'accepted', targetCalendar, [targetCalendar]),
    ).rejects.toThrow();

    // The inbox message must survive a failed response — deleting it would lose the
    // reply the organizer never received.
    expect(mockFetch.mock.calls.some((c) => c[1].method === 'DELETE')).toBe(false);
  });

  it('refetches and reapplies the response once when the PUT hits a 412 conflict', async () => {
    const invitation = makeInvitation();
    const href = '/remote.php/dav/calendars/bob/personal/invite-001.ics';
    const staleIcs = makeCalendarEventIcs();
    // The organizer moved the meeting: the fresh copy carries a different DTSTART.
    const freshIcs = makeCalendarEventIcs().replace('20260828T140000', '20260828T160000').replace('20260828T150000', '20260828T170000');

    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 207, text: async () => multistatusWithEvent(href, staleIcs, '"etag-old"') })
      .mockResolvedValueOnce({ ok: false, status: 412, text: async () => 'precondition failed' }) // PUT conflict
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => freshIcs, headers: new Headers({ ETag: '"etag-new"' }) }) // refetch GET
      .mockResolvedValueOnce({ ok: true, status: 204 }) // PUT retry
      .mockResolvedValueOnce({ ok: true, status: 204 }); // DELETE inbox

    await respondToInvitation(account, invitation, 'accepted', targetCalendar, [targetCalendar]);

    const puts = mockFetch.mock.calls.filter((c) => c[1].method === 'PUT');
    expect(puts).toHaveLength(2);
    expect(puts[0][1].headers['If-Match']).toBe('"etag-old"');
    expect(puts[1][1].headers['If-Match']).toBe('"etag-new"');
    // The retry carries the fresh copy's content (16:00), not the stale read.
    const retryBody = (puts[1][1].body as string).replace(/\r?\n[ \t]/g, '');
    expect(retryBody).toContain('20260828T160000');
    expect(retryBody).toContain('PARTSTAT=ACCEPTED');
  });
});

describe('updateAttendeeStatus', () => {
  it('PUTs the updated event and relies on server scheduling when changing to tentative', async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => makeCalendarEventIcs() }) // GET
      .mockResolvedValueOnce({ ok: true, status: 204 }); // PUT

    const nextAttendees = await updateAttendeeStatus(account, existingEvent, 'tentative');

    expect(mockFetch).toHaveBeenCalledTimes(2);

    const getCall = mockFetch.mock.calls[0];
    expect(getCall[0]).toBe(existingEvent.href);
    expect(getCall[1].method).toBe('GET');

    const putCall = mockFetch.mock.calls[1];
    expect(putCall[0]).toBe(existingEvent.href);
    expect(putCall[1].method).toBe('PUT');
    const putBody = putCall[1].body as string;
    const unfolded = putBody.replace(/\r?\n[ \t]/g, '');
    expect(unfolded).toContain('PARTSTAT=TENTATIVE');
    expect(unfolded).toContain('RSVP=FALSE');
    expect(unfolded).not.toMatch(/^METHOD:/m);
    // REPLY must not bump the organizer's SEQUENCE.
    expect(unfolded).toContain('SEQUENCE:1');

    expect(nextAttendees).toEqual([
      expect.objectContaining({
        email: 'bob@example.com',
        displayName: 'Bob',
        partstat: 'tentative',
        role: 'REQ-PARTICIPANT',
        rsvp: false,
      }),
    ]);
  });

  it('sends the copy ETag as If-Match when the GET provides one', async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => makeCalendarEventIcs(), headers: new Headers({ ETag: '"etag-x"' }) })
      .mockResolvedValueOnce({ ok: true, status: 204 });

    await updateAttendeeStatus(account, existingEvent, 'accepted');

    const putCall = mockFetch.mock.calls[1];
    expect(putCall[1].headers['If-Match']).toBe('"etag-x"');
  });

  it('refetches once and retries when the PUT conflicts with a concurrent edit', async () => {
    const freshIcs = makeCalendarEventIcs().replace('SUMMARY:Team meeting', 'SUMMARY:Team meeting (moved)');

    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => makeCalendarEventIcs(), headers: new Headers({ ETag: '"etag-1"' }) })
      .mockResolvedValueOnce({ ok: false, status: 412, text: async () => 'conflict' })
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => freshIcs, headers: new Headers({ ETag: '"etag-2"' }) })
      .mockResolvedValueOnce({ ok: true, status: 204 });

    const nextAttendees = await updateAttendeeStatus(account, existingEvent, 'tentative');

    const puts = mockFetch.mock.calls.filter((c) => c[1].method === 'PUT');
    expect(puts).toHaveLength(2);
    expect(puts[1][1].headers['If-Match']).toBe('"etag-2"');
    const retryBody = (puts[1][1].body as string).replace(/\r?\n[ \t]/g, '');
    // The retry is built from the fresh copy: the concurrent organizer edit survives.
    expect(retryBody).toContain('Team meeting (moved)');
    expect(retryBody).toContain('PARTSTAT=TENTATIVE');
    expect(nextAttendees?.[0]?.partstat).toBe('tentative');
  });

  it('decline PUTs PARTSTAT=DECLINED and keeps the event resource', async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => makeCalendarEventIcs() }) // GET
      .mockResolvedValueOnce({ ok: true, status: 204 }); // PUT

    const nextAttendees = await updateAttendeeStatus(account, existingEvent, 'declined');

    expect(mockFetch).toHaveBeenCalledTimes(2);

    const putCall = mockFetch.mock.calls[1];
    expect(putCall[1].method).toBe('PUT');
    const putBody = (putCall[1].body as string).replace(/\r?\n[ \t]/g, '');
    expect(putBody).toContain('PARTSTAT=DECLINED');

    expect(mockFetch.mock.calls.some((c) => c[1].method === 'DELETE')).toBe(false);

    expect(nextAttendees).toEqual([
      expect.objectContaining({ email: 'bob@example.com', partstat: 'declined' }),
    ]);
  });

  it('patches PARTSTAT on recurrence overrides too, not only the master VEVENT', async () => {
    const override = `BEGIN:VEVENT\r\nUID:invite-001\r\nRECURRENCE-ID;TZID=Europe/Paris:20260904T140000\r\nDTSTAMP:20260827T120000Z\r\nSEQUENCE:1\r\nDTSTART;TZID=Europe/Paris:20260904T140000\r\nDTEND;TZID=Europe/Paris:20260904T150000\r\nSUMMARY:Team meeting (moved)\r\nORGANIZER;CN=Alice:mailto:alice@example.com\r\nATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;RSVP=FALSE;PARTSTAT=ACCEPTED;CN=Bob:mailto:bob@example.com\r\nEND:VEVENT\r\n`;
    const recurringIcs = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\nBEGIN:VEVENT\r\nUID:invite-001\r\nDTSTAMP:20260827T120000Z\r\nSEQUENCE:1\r\nDTSTART;TZID=Europe/Paris:20260828T140000\r\nDTEND;TZID=Europe/Paris:20260828T150000\r\nRRULE:FREQ=WEEKLY\r\nSUMMARY:Team meeting\r\nORGANIZER;CN=Alice:mailto:alice@example.com\r\nATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;RSVP=FALSE;PARTSTAT=ACCEPTED;CN=Bob:mailto:bob@example.com\r\nEND:VEVENT\r\n${override}END:VCALENDAR`;

    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => recurringIcs })
      .mockResolvedValueOnce({ ok: true, status: 204 });

    await updateAttendeeStatus(account, existingEvent, 'tentative');

    const putBody = (mockFetch.mock.calls[1][1].body as string).replace(/\r?\n[ \t]/g, '');
    expect(putBody.match(/PARTSTAT=TENTATIVE/g)).toHaveLength(2);
  });

  it('refuses to guess the attendee when the username fallback is ambiguous', async () => {
    const noEmailAccount: Account = { ...account, email: undefined };
    const ambiguousIcs = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\nBEGIN:VEVENT\r\nUID:invite-001\r\nDTSTAMP:20260827T120000Z\r\nDTSTART:20260828T140000Z\r\nDTEND:20260828T150000Z\r\nSUMMARY:Team meeting\r\nORGANIZER;CN=Alice:mailto:alice@example.com\r\nATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:bob@a.com\r\nATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:bob@b.com\r\nEND:VEVENT\r\nEND:VCALENDAR`;

    mockFetch.mockResolvedValueOnce({ ok: true, status: 200, text: async () => ambiguousIcs });

    await expect(updateAttendeeStatus(noEmailAccount, existingEvent, 'accepted')).rejects.toThrow(
      'Current account is not an attendee of this event',
    );
    // No PUT must have happened.
    expect(mockFetch.mock.calls.filter((c) => c[1]?.method === 'PUT')).toHaveLength(0);
  });

  it('throws when the current account is not an attendee', async () => {
    const otherAccount: Account = { ...account, email: 'nobody@example.com', username: 'nobody' };
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: async () => makeCalendarEventIcs(),
    });

    await expect(updateAttendeeStatus(otherAccount, existingEvent, 'tentative')).rejects.toThrow(
      'Current account is not an attendee of this event',
    );
  });
});

describe('respondToInvitation — review round 2', () => {
  const masterRecurring = (partstat: string) =>
    `BEGIN:VEVENT\r\nUID:invite-001\r\nDTSTAMP:20260827T120000Z\r\nSEQUENCE:2\r\nDTSTART;TZID=Europe/Paris:20260828T140000\r\nDTEND;TZID=Europe/Paris:20260828T150000\r\nRRULE:FREQ=WEEKLY\r\nSUMMARY:Weekly meeting\r\nORGANIZER;CN=Alice:mailto:alice@example.com\r\nATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;RSVP=FALSE;PARTSTAT=${partstat};CN=Bob:mailto:bob@example.com\r\nEND:VEVENT\r\n`;

  const overrideVevent = (partstat: string) =>
    `BEGIN:VEVENT\r\nUID:invite-001\r\nRECURRENCE-ID;TZID=Europe/Paris:20260904T140000\r\nDTSTAMP:20260827T120000Z\r\nSEQUENCE:2\r\nDTSTART;TZID=Europe/Paris:20260904T160000\r\nDTEND;TZID=Europe/Paris:20260904T170000\r\nSUMMARY:Weekly meeting (moved)\r\nORGANIZER;CN=Alice:mailto:alice@example.com\r\nATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;RSVP=FALSE;PARTSTAT=${partstat};CN=Bob:mailto:bob@example.com\r\nEND:VEVENT\r\n`;

  const copyIcs = (masterPartstat: string, overridePartstat?: string) =>
    `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\n${masterRecurring(masterPartstat)}${overridePartstat ? overrideVevent(overridePartstat) : ''}END:VCALENDAR`;

  // A masterless REQUEST: the organizer moved a single occurrence and asks only for
  // that instance. No series master is included.
  const singleOccurrenceInvitation = () => parseInvitation({
    ics: `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\nMETHOD:REQUEST\r\n${overrideVevent('NEEDS-ACTION')}END:VCALENDAR`,
    href: 'https://cloud.example.com/remote.php/dav/calendars/bob/inbox/invite-001.ics',
  }, account)!;

  it('declining one occurrence leaves the series master participation untouched', async () => {
    const invitation = singleOccurrenceInvitation();
    const href = '/remote.php/dav/calendars/bob/personal/invite-001.ics';

    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 207, text: async () => multistatusWithEvent(href, copyIcs('ACCEPTED', 'ACCEPTED')) })
      .mockResolvedValueOnce({ ok: true, status: 204 }) // PUT
      .mockResolvedValueOnce({ ok: true, status: 204 }); // DELETE inbox

    await respondToInvitation(account, invitation, 'declined', targetCalendar, [targetCalendar]);

    const body = (mockFetch.mock.calls[1][1].body as string).replace(/\r?\n[ \t]/g, '');
    // The override is declined…
    const overrideIdx = body.indexOf('RECURRENCE-ID');
    expect(overrideIdx).toBeGreaterThan(-1);
    expect(body.slice(overrideIdx)).toContain('PARTSTAT=DECLINED');
    // …but the series master keeps Bob's ACCEPTED state — he only declined this instance.
    const masterIdx = body.indexOf('RRULE');
    expect(masterIdx).toBeGreaterThan(-1);
    expect(body.slice(masterIdx, overrideIdx)).toContain('PARTSTAT=ACCEPTED');
  });

  it('imports the requested override into the copy when the server never reflected it', async () => {
    const invitation = singleOccurrenceInvitation();
    const href = '/remote.php/dav/calendars/bob/personal/invite-001.ics';

    mockFetch
      // The copy has only the series master — no override for the moved instance.
      .mockResolvedValueOnce({ ok: true, status: 207, text: async () => multistatusWithEvent(href, copyIcs('ACCEPTED')) })
      .mockResolvedValueOnce({ ok: true, status: 204 })
      .mockResolvedValueOnce({ ok: true, status: 204 });

    await respondToInvitation(account, invitation, 'declined', targetCalendar, [targetCalendar]);

    const body = (mockFetch.mock.calls[1][1].body as string).replace(/\r?\n[ \t]/g, '');
    // The override is imported with the reply state attached.
    expect(body).toContain('RECURRENCE-ID');
    expect(body).toContain('PARTSTAT=DECLINED');
    // Master untouched.
    expect(body.slice(body.indexOf('RRULE'), body.indexOf('RECURRENCE-ID'))).toContain('PARTSTAT=ACCEPTED');
  });

  it('refuses to create when a calendar lookup failed, preserving the inbox message', async () => {
    const invitation = makeInvitation();

    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 207, text: async () => emptyMultistatus }) // personal: empty
      .mockResolvedValueOnce({ ok: false, status: 403, text: async () => 'forbidden' }); // work: lookup fails

    await expect(
      respondToInvitation(account, invitation, 'accepted', targetCalendar, [targetCalendar, workCalendar]),
    ).rejects.toThrow(/could not verify every calendar/);

    // Neither a possibly-duplicating create nor the inbox deletion may happen.
    expect(mockFetch.mock.calls.some((c) => c[1].method === 'PUT')).toBe(false);
    expect(mockFetch.mock.calls.some((c) => c[1].method === 'DELETE')).toBe(false);
  });

  it('never searches shared calendars and creates in the own target instead', async () => {
    const invitation = makeInvitation();
    const sharedCalendar: CalendarMeta = {
      ...workCalendar,
      displayName: 'Team (shared by alice)',
      isShared: true,
    };

    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 207, text: async () => emptyMultistatus }) // personal only
      .mockResolvedValueOnce({ ok: true, status: 201 }) // PUT create
      .mockResolvedValueOnce({ ok: true, status: 204 }); // DELETE inbox

    await respondToInvitation(account, invitation, 'accepted', targetCalendar, [targetCalendar, sharedCalendar]);

    // No REPORT ever hits the shared calendar: a match there would be the owner's resource.
    expect(mockFetch.mock.calls.some(
      (c) => typeof c[0] === 'string' && c[0].includes('/work/') && c[1].method === 'REPORT',
    )).toBe(false);
    // The reply copy is created in Bob's own target calendar.
    const putCall = mockFetch.mock.calls[1];
    expect(putCall[0]).toBe('https://cloud.example.com/remote.php/dav/calendars/bob/personal/invite-001.ics');
  });

  it('refuses a shared calendar as the create destination', async () => {
    const invitation = makeInvitation();
    const sharedTarget: CalendarMeta = { ...targetCalendar, isShared: true };

    await expect(
      respondToInvitation(account, invitation, 'accepted', sharedTarget, [sharedTarget]),
    ).rejects.toThrow(/shared calendar/);

    expect(mockFetch.mock.calls.some((c) => c[1].method === 'PUT')).toBe(false);
  });

  it('decodes XML-escaped quotes in the copy ETag before sending If-Match', async () => {
    const invitation = makeInvitation();
    const href = '/remote.php/dav/calendars/bob/personal/invite-001.ics';

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 207,
        text: async () => multistatusWithEvent(href, makeCalendarEventIcs(), '&quot;etag-escaped&quot;'),
      })
      .mockResolvedValueOnce({ ok: true, status: 204 })
      .mockResolvedValueOnce({ ok: true, status: 204 });

    await respondToInvitation(account, invitation, 'accepted', targetCalendar, [targetCalendar]);

    const putCall = mockFetch.mock.calls[1];
    expect(putCall[1].headers['If-Match']).toBe('"etag-escaped"');
  });
});

describe('respondToInvitation — review round 3', () => {
  const parisVtimezone =
    'BEGIN:VTIMEZONE\r\nTZID:Europe/Paris\r\nBEGIN:STANDARD\r\nDTSTART:19701025T030000\r\nRRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU\r\nTZOFFSETFROM:+0200\r\nTZOFFSETTO:+0100\r\nTZNAME:CET\r\nEND:STANDARD\r\nBEGIN:DAYLIGHT\r\nDTSTART:19700329T020000\r\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU\r\nTZOFFSETFROM:+0100\r\nTZOFFSETTO:+0200\r\nTZNAME:CEST\r\nEND:DAYLIGHT\r\nEND:VTIMEZONE\r\n';

  const masterRecurring = (partstat: string) =>
    `BEGIN:VEVENT\r\nUID:invite-001\r\nDTSTAMP:20260827T120000Z\r\nSEQUENCE:2\r\nDTSTART;TZID=Europe/Paris:20260828T140000\r\nDTEND;TZID=Europe/Paris:20260828T150000\r\nRRULE:FREQ=WEEKLY\r\nSUMMARY:Weekly meeting\r\nORGANIZER;CN=Alice:mailto:alice@example.com\r\nATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;RSVP=FALSE;PARTSTAT=${partstat};CN=Bob:mailto:bob@example.com\r\nEND:VEVENT\r\n`;

  const overrideVevent = (partstat: string) =>
    `BEGIN:VEVENT\r\nUID:invite-001\r\nRECURRENCE-ID;TZID=Europe/Paris:20260904T140000\r\nDTSTAMP:20260827T120000Z\r\nSEQUENCE:2\r\nDTSTART;TZID=Europe/Paris:20260904T160000\r\nDTEND;TZID=Europe/Paris:20260904T170000\r\nSUMMARY:Weekly meeting (moved)\r\nORGANIZER;CN=Alice:mailto:alice@example.com\r\nATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;RSVP=FALSE;PARTSTAT=${partstat};CN=Bob:mailto:bob@example.com\r\nEND:VEVENT\r\n`;

  it('updates the existing override instead of duplicating it when only one object embeds the timezone', async () => {
    // The REQUEST carries the VTIMEZONE definition, the attendee's copy does not — the
    // app itself writes zoned overrides without embedding definitions. Resolved-instinct
    // matching would compute different instants for the same recurrence id and append a
    // duplicate override instead of updating the existing one.
    const invitation = parseInvitation({
      ics: `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\nMETHOD:REQUEST\r\n${parisVtimezone}${overrideVevent('NEEDS-ACTION')}END:VCALENDAR`,
      href: 'https://cloud.example.com/remote.php/dav/calendars/bob/inbox/invite-001.ics',
    }, account)!;
    const copyWithoutTz = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\n${masterRecurring('ACCEPTED')}${overrideVevent('ACCEPTED')}END:VCALENDAR`;
    const href = '/remote.php/dav/calendars/bob/personal/invite-001.ics';

    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 207, text: async () => multistatusWithEvent(href, copyWithoutTz) })
      .mockResolvedValueOnce({ ok: true, status: 204 })
      .mockResolvedValueOnce({ ok: true, status: 204 });

    await respondToInvitation(account, invitation, 'declined', targetCalendar, [targetCalendar]);

    const body = (mockFetch.mock.calls[1][1].body as string).replace(/\r?\n[ \t]/g, '');
    // Exactly ONE override for that recurrence id — updated, not duplicated.
    expect(body.match(/RECURRENCE-ID/g)).toHaveLength(1);
    expect(body.slice(body.indexOf('RECURRENCE-ID'))).toContain('PARTSTAT=DECLINED');
  });

  it('merges the timezone definition referenced by an imported override', async () => {
    // Realistic shape: the REQUEST embeds the Europe/Paris definition, the attendee's
    // copy has only the series master (no VTIMEZONE). The imported override must carry
    // the definition along — otherwise readers treat its wall times as floating and can
    // display the occurrence hours away from the intended instant.
    const invitation = parseInvitation({
      ics: `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\nMETHOD:REQUEST\r\n${parisVtimezone}${overrideVevent('NEEDS-ACTION')}END:VCALENDAR`,
      href: 'https://cloud.example.com/remote.php/dav/calendars/bob/inbox/invite-001.ics',
    }, account)!;
    const copyMasterOnly = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\n${masterRecurring('ACCEPTED')}END:VCALENDAR`;
    const href = '/remote.php/dav/calendars/bob/personal/invite-001.ics';

    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 207, text: async () => multistatusWithEvent(href, copyMasterOnly) })
      .mockResolvedValueOnce({ ok: true, status: 204 })
      .mockResolvedValueOnce({ ok: true, status: 204 });

    await respondToInvitation(account, invitation, 'declined', targetCalendar, [targetCalendar]);

    const body = (mockFetch.mock.calls[1][1].body as string).replace(/\r?\n[ \t]/g, '');
    expect(body).toContain('RECURRENCE-ID');
    expect(body).toContain('BEGIN:VTIMEZONE');
    expect(body).toContain('TZID:Europe/Paris');
    expect(body).toContain('TZOFFSETTO:+0100');
  });
});
