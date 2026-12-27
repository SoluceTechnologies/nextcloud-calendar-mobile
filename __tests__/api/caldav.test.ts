import { deleteEvent, fetchEventResource, moveEvent, updateEvent, syncCollection, fetchEvents, fetchEventsByHrefs, fetchCalendars, putEvent, validateCredentials, MULTIGET_BATCH, buildEventHref, findFileHrefById } from '../../src/services/nextcloud/caldav';
import type { Account, CalendarMeta } from '../../src/types';
import { clearSubscriptionFeedCache } from '../../src/services/nextcloud/subscriptionFeedCache';

const account: Account = {
  id: 'acc-1',
  displayName: 'Work',
  baseUrl: 'https://cloud.example.com',
  username: 'john',
  appPassword: 'xxxx',
  davUserId: 'john',
};

const targetCalendar: CalendarMeta = {
  id: 'cal-work',
  accountId: 'acc-1',
  displayName: 'Work',
  color: '#ff0000',
  ctag: '1',
  url: 'https://cloud.example.com/remote.php/dav/calendars/john/work/',
  slug: 'work',
};

const mockFetch = jest.fn();
(globalThis as any).fetch = mockFetch;

beforeEach(() => {
  jest.clearAllMocks();
  clearSubscriptionFeedCache();
});

describe('deleteEvent', () => {
  it('sends DELETE to the given href', async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 204 });
    await deleteEvent(account, 'https://cloud.example.com/remote.php/dav/calendars/john/personal/uid-abc.ics');
    expect(mockFetch).toHaveBeenCalledWith(
      'https://cloud.example.com/remote.php/dav/calendars/john/personal/uid-abc.ics',
      expect.objectContaining({ method: 'DELETE' })
    );
  });

  it('treats 404 as success (already deleted)', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 404 });
    await expect(
      deleteEvent(account, 'https://cloud.example.com/remote.php/dav/calendars/john/personal/uid-abc.ics')
    ).resolves.toBeUndefined();
  });

  it('throws on other error status', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500 });
    await expect(
      deleteEvent(account, 'https://cloud.example.com/remote.php/dav/calendars/john/personal/uid-abc.ics')
    ).rejects.toThrow('deleteEvent HTTP 500');
  });
});

describe('moveEvent', () => {
  const fromHref = 'https://cloud.example.com/remote.php/dav/calendars/john/personal/uid-abc.ics';

  it('sends MOVE from the source href to the target collection with Destination + Overwrite', async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 201 });
    await moveEvent(account, fromHref, targetCalendar, 'uid-abc');
    expect(mockFetch).toHaveBeenCalledWith(
      fromHref,
      expect.objectContaining({
        method: 'MOVE',
        headers: expect.objectContaining({
          Destination: 'https://cloud.example.com/remote.php/dav/calendars/john/work/uid-abc.ics',
          Overwrite: 'F',
        }),
      })
    );
  });

  it('treats 204 No Content as success', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 204 });
    await expect(moveEvent(account, fromHref, targetCalendar, 'uid-abc')).resolves.toBeUndefined();
  });

  it('refuses to replace an event that is already in the target calendar', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 412, text: () => Promise.resolve('') });
    await expect(moveEvent(account, fromHref, targetCalendar, 'uid-abc')).rejects.toMatchObject({ status: 409 });
  });

  it('throws on error status', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 502, text: () => Promise.resolve('') });
    await expect(moveEvent(account, fromHref, targetCalendar, 'uid-abc')).rejects.toThrow('moveEvent HTTP 502');
  });
});

describe('syncCollection', () => {
  const cal = targetCalendar;

  it('sends a sync-collection REPORT carrying the token and parses changed/deleted/token', async () => {
    const xml = `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:">
  <d:response>
    <d:href>/remote.php/dav/calendars/john/work/a.ics</d:href>
    <d:propstat><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
  </d:response>
  <d:response>
    <d:href>/remote.php/dav/calendars/john/work/gone.ics</d:href>
    <d:status>HTTP/1.1 404 Not Found</d:status>
  </d:response>
  <d:sync-token>http://sabre.io/ns/sync/42</d:sync-token>
</d:multistatus>`;
    mockFetch.mockResolvedValue({ status: 207, text: async () => xml });

    const res = await syncCollection(account, cal, 'http://sabre.io/ns/sync/40');

    expect(mockFetch).toHaveBeenCalledWith(cal.url, expect.objectContaining({ method: 'REPORT' }));
    const body = mockFetch.mock.calls[0][1].body as string;
    expect(body).toContain('sync-collection');
    expect(body).toContain('<d:sync-token>http://sabre.io/ns/sync/40</d:sync-token>');
    expect(res.changed).toEqual(['https://cloud.example.com/remote.php/dav/calendars/john/work/a.ics']);
    expect(res.deleted).toEqual(['https://cloud.example.com/remote.php/dav/calendars/john/work/gone.ics']);
    expect(res.newToken).toBe('http://sabre.io/ns/sync/42');
    expect(res.reset).toBe(false);
  });

  it('sends an empty sync-token on first run (no stored token)', async () => {
    mockFetch.mockResolvedValue({
      status: 207,
      text: async () => `<d:multistatus xmlns:d="DAV:"><d:sync-token>t1</d:sync-token></d:multistatus>`,
    });
    await syncCollection(account, cal, undefined);
    const body = mockFetch.mock.calls[0][1].body as string;
    expect(body).toContain('<d:sync-token></d:sync-token>');
  });

  it('returns undefined newToken when server sends an empty sync-token', async () => {
    mockFetch.mockResolvedValue({
      status: 207,
      text: async () => `<d:multistatus xmlns:d="DAV:"><d:response><d:href>/p/a.ics</d:href><d:propstat><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response><d:sync-token></d:sync-token></d:multistatus>`,
    });
    const res = await syncCollection(account, cal, 't0');
    expect(res.newToken).toBeUndefined();
    expect(res.reset).toBe(false);
  });

  it('signals reset on 507 (invalid/expired token)', async () => {
    mockFetch.mockResolvedValue({ status: 507, text: async () => '' });
    const res = await syncCollection(account, cal, 'stale');
    expect(res.reset).toBe(true);
  });
});

describe('fetchEvents', () => {
  const range = { s: new Date('2026-08-01T00:00:00Z'), e: new Date('2026-09-01T00:00:00Z') };
  const respFor = (ics: string, path: string) =>
    `<d:response><d:href>${path}</d:href><d:propstat><d:prop><cal:calendar-data>${ics}</cal:calendar-data></d:prop></d:propstat></d:response>`;
  const multistatus = (inner: string) =>
    `<d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav">${inner}</d:multistatus>`;

  it('issues separate VEVENT and VTODO queries and merges Deck cards (VTODO)', async () => {
    const eventIcs = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:ev-1\r\nSUMMARY:Meeting\r\nDTSTART:20260815T090000Z\r\nDTEND:20260815T100000Z\r\nEND:VEVENT\r\nEND:VCALENDAR';
    const deckIcs = 'BEGIN:VCALENDAR\r\nBEGIN:VTODO\r\nUID:deck-1\r\nSUMMARY:Card\r\nDUE:20260816T090000Z\r\nEND:VTODO\r\nEND:VCALENDAR';

    mockFetch.mockImplementation((_url: string, opts: any) => {
      const body = opts.body as string;
      const xml = body.includes('name="VTODO"')
        ? multistatus(respFor(deckIcs, '/cal/deck-1.ics'))
        : multistatus(respFor(eventIcs, '/cal/ev-1.ics'));
      return Promise.resolve({ status: 207, text: async () => xml });
    });

    const events = await fetchEvents(account, targetCalendar, range.s, range.e);

    expect(mockFetch).toHaveBeenCalledTimes(2);
    const comps = mockFetch.mock.calls.map((c) =>
      (c[1].body as string).includes('name="VTODO"') ? 'VTODO' : 'VEVENT');
    expect(comps).toEqual(expect.arrayContaining(['VEVENT', 'VTODO']));
    expect(events.map((e) => e.uid).sort()).toEqual(['deck-1', 'ev-1']);
  });

  it('still returns VEVENTs when the VTODO query is rejected by the server', async () => {
    const eventIcs = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:ev-1\r\nSUMMARY:Meeting\r\nDTSTART:20260815T090000Z\r\nDTEND:20260815T100000Z\r\nEND:VEVENT\r\nEND:VCALENDAR';
    const resp = `<d:response><d:href>/cal/ev-1.ics</d:href><d:propstat><d:prop><cal:calendar-data>${eventIcs}</cal:calendar-data></d:prop></d:propstat></d:response>`;
    mockFetch.mockImplementation((_url: string, opts: any) => {
      const body = opts.body as string;
      if (body.includes('name="VTODO"')) return Promise.resolve({ status: 400, text: async () => '' });
      return Promise.resolve({
        status: 207,
        text: async () => `<d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav">${resp}</d:multistatus>`,
      });
    });

    const events = await fetchEvents(account, targetCalendar, range.s, range.e);
    expect(events.map((e) => e.uid)).toEqual(['ev-1']);
  });

  it('skips the VTODO REPORT when the calendar is not task-capable', async () => {
    const eventIcs = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:ev-1\r\nSUMMARY:Meeting\r\nDTSTART:20260815T090000Z\r\nDTEND:20260815T100000Z\r\nEND:VEVENT\r\nEND:VCALENDAR';
    mockFetch.mockImplementation((_url: string, opts: any) => {
      const body = opts.body as string;
      if (body.includes('name="VTODO"')) {
        return Promise.resolve({ status: 207, text: async () => multistatus('') });
      }
      return Promise.resolve({ status: 207, text: async () => multistatus(respFor(eventIcs, '/cal/ev-1.ics')) });
    });

    const events = await fetchEvents(account, { ...targetCalendar, supportsTasks: false }, range.s, range.e);

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0][1].body).toContain('name="VEVENT"');
    expect(events.map((e) => e.uid)).toEqual(['ev-1']);
  });

  it('skips the VEVENT REPORT when the calendar is not event-capable', async () => {
    const deckIcs = 'BEGIN:VCALENDAR\r\nBEGIN:VTODO\r\nUID:deck-1\r\nSUMMARY:Card\r\nDUE:20260816T090000Z\r\nEND:VTODO\r\nEND:VCALENDAR';
    mockFetch.mockImplementation((_url: string, opts: any) => {
      const body = opts.body as string;
      if (body.includes('name="VTODO"')) {
        return Promise.resolve({ status: 207, text: async () => multistatus(respFor(deckIcs, '/cal/deck-1.ics')) });
      }
      return Promise.resolve({ status: 207, text: async () => multistatus('') });
    });

    const events = await fetchEvents(account, { ...targetCalendar, supportsEvents: false }, range.s, range.e);

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0][1].body).toContain('name="VTODO"');
    expect(events.map((e) => e.uid)).toEqual(['deck-1']);
  });

  it('treats a VTODO failure as fatal when it is the only REPORT fired', async () => {
    mockFetch.mockImplementation((_url: string, opts: any) => {
      const body = opts.body as string;
      if (body.includes('name="VTODO"')) return Promise.resolve({ status: 500, text: async () => '' });
      return Promise.resolve({ status: 207, text: async () => multistatus('') });
    });

    await expect(
      fetchEvents(account, { ...targetCalendar, supportsEvents: false }, range.s, range.e),
    ).rejects.toThrow('fetchEvents HTTP 500');
    expect(
      mockFetch.mock.calls.every((c) => !(c[1].body as string).includes('name="VEVENT"')),
    ).toBe(true);
  });

  it('treats a VTODO failure as fatal on mixed calendars that explicitly support tasks', async () => {
    mockFetch.mockImplementation((_url: string, opts: any) => {
      const body = opts.body as string;
      if (body.includes('name="VTODO"')) return Promise.resolve({ status: 500, text: async () => '' });
      return Promise.resolve({ status: 207, text: async () => multistatus('') });
    });

    await expect(
      fetchEvents(account, { ...targetCalendar, supportsTasks: true }, range.s, range.e),
    ).rejects.toThrow('fetchEvents HTTP 500');
  });

  it('still tolerates a VTODO failure when the VEVENT REPORT also fired', async () => {
    const eventIcs = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:ev-1\r\nSUMMARY:Meeting\r\nDTSTART:20260815T090000Z\r\nDTEND:20260815T100000Z\r\nEND:VEVENT\r\nEND:VCALENDAR';
    mockFetch.mockImplementation((_url: string, opts: any) => {
      const body = opts.body as string;
      if (body.includes('name="VTODO"')) return Promise.resolve({ status: 500, text: async () => '' });
      return Promise.resolve({ status: 207, text: async () => multistatus(respFor(eventIcs, '/cal/ev-1.ics')) });
    });

    const events = await fetchEvents(account, targetCalendar, range.s, range.e);
    expect(events.map((e) => e.uid)).toEqual(['ev-1']);
  });

  it('fires both REPORTs when the component metadata is contradictory (both false)', async () => {
    const eventIcs = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:ev-1\r\nSUMMARY:Meeting\r\nDTSTART:20260815T090000Z\r\nDTEND:20260815T100000Z\r\nEND:VEVENT\r\nEND:VCALENDAR';
    mockFetch.mockImplementation((_url: string, opts: any) => {
      const body = opts.body as string;
      if (body.includes('name="VTODO"')) return Promise.resolve({ status: 400, text: async () => '' });
      return Promise.resolve({ status: 207, text: async () => multistatus(respFor(eventIcs, '/cal/ev-1.ics')) });
    });

    await fetchEvents(account, { ...targetCalendar, supportsEvents: false, supportsTasks: false }, range.s, range.e);

    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('fires both REPORTs when component support is unknown (legacy rows)', async () => {
    const eventIcs = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:ev-1\r\nSUMMARY:Meeting\r\nDTSTART:20260815T090000Z\r\nDTEND:20260815T100000Z\r\nEND:VEVENT\r\nEND:VCALENDAR';
    mockFetch.mockImplementation((_url: string, opts: any) => {
      const body = opts.body as string;
      if (body.includes('name="VTODO"')) return Promise.resolve({ status: 400, text: async () => '' });
      return Promise.resolve({ status: 207, text: async () => multistatus(respFor(eventIcs, '/cal/ev-1.ics')) });
    });

    await fetchEvents(account, targetCalendar, range.s, range.e);

    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('queries the contact_birthdays collection without a time-range', async () => {
    const birthdayCal: CalendarMeta = {
      ...targetCalendar,
      id: 'cal-bdays',
      url: 'https://cloud.example.com/remote.php/dav/calendars/john/contact_birthdays/',
      slug: 'contact_birthdays',
      isReadOnly: true,
    };
    const bdayIcs =
      'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:bday-1\r\nSUMMARY:🎂 Leon Green (2000)\r\n' +
      'DTSTART;VALUE=DATE:20000815\r\nDTEND;VALUE=DATE:20000816\r\nRRULE:FREQ=YEARLY\r\n' +
      'TRANSP:TRANSPARENT\r\nEND:VEVENT\r\nEND:VCALENDAR';

    mockFetch.mockImplementation((_url: string, opts: any) => {
      const body = opts.body as string;
      if (body.includes('name="VTODO"')) return Promise.resolve({ status: 400, text: async () => '' });
      return Promise.resolve({ status: 207, text: async () => multistatus(respFor(bdayIcs, '/cal/bday.ics')) });
    });

    const events = await fetchEvents(account, birthdayCal, range.s, range.e);

    const veventCall = mockFetch.mock.calls.find((c) =>
      (c[1].body as string).includes('name="VEVENT"'));
    expect(veventCall[1].body).not.toContain('time-range');
    // yearly recurrence is expanded client-side into the requested window
    expect(events.length).toBe(1);
    expect(events[0].uid).toMatch(/^bday-1_occ_/);
    expect(events[0].allDay).toBe(true);
  });

  it('keeps the time-range filter for regular calendars', async () => {
    mockFetch.mockResolvedValue({ status: 207, text: async () => multistatus('') });

    await fetchEvents(account, targetCalendar, range.s, range.e);

    const veventCall = mockFetch.mock.calls.find((c) =>
      (c[1].body as string).includes('name="VEVENT"'));
    expect(veventCall[1].body).toContain('time-range');
  });
});

describe('fetchEventsByHrefs', () => {
  const cal = targetCalendar;
  const range = { s: new Date('2026-01-01T00:00:00Z'), e: new Date('2026-12-31T00:00:00Z') };
  const icsFor = (uid: string) =>
    `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:${uid}\r\nSUMMARY:${uid}\r\nDTSTART:20260615T090000Z\r\nDTEND:20260615T100000Z\r\nEND:VEVENT\r\nEND:VCALENDAR`;
  const respFor = (path: string, uid: string) =>
    `<d:response><d:href>${path}</d:href><d:propstat><d:prop><cal:calendar-data>${icsFor(uid)}</cal:calendar-data></d:prop></d:propstat></d:response>`;

  it('sends one multiget with all hrefs when under the batch size', async () => {
    const xml = `<d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav">${respFor('/p/a.ics', 'a')}</d:multistatus>`;
    mockFetch.mockResolvedValue({ status: 207, text: async () => xml });

    const { events, returnedHrefs } = await fetchEventsByHrefs(
      account, cal, ['https://cloud.example.com/p/a.ics'], range.s, range.e,
    );

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const body = mockFetch.mock.calls[0][1].body as string;
    expect(body).toContain('calendar-multiget');
    expect(body).toContain('<d:href>/p/a.ics</d:href>');
    expect(events.map((e) => e.uid)).toEqual(['a']);
    expect(returnedHrefs).toEqual(new Set(['https://cloud.example.com/p/a.ics']));
  });

  it('splits into multiple requests above MULTIGET_BATCH', async () => {
    mockFetch.mockResolvedValue({
      status: 207,
      text: async () => `<d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav"></d:multistatus>`,
    });
    const hrefs = Array.from({ length: MULTIGET_BATCH + 1 }, (_, i) => `https://cloud.example.com/p/${i}.ics`);
    await fetchEventsByHrefs(account, cal, hrefs, range.s, range.e);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('returns no events for an empty href list without hitting the network', async () => {
    const { events, returnedHrefs } = await fetchEventsByHrefs(account, cal, [], range.s, range.e);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(events).toEqual([]);
    expect(returnedHrefs.size).toBe(0);
  });
});

describe('fetchCalendars', () => {
  const propfind = (displayname: string, extra = '') => `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:" xmlns:cs="http://calendarserver.org/ns/" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:response>
    <d:href>/remote.php/dav/calendars/john/comics/</d:href>
    <d:propstat>
      <d:prop>
        <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
        <d:displayname>${displayname}</d:displayname>
        <cs:getctag>42</cs:getctag>
        ${extra}
      </d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
  </d:response>
</d:multistatus>`;

  const propfindWithResourceType = (displayname: string, resourceType: string) =>
    propfind(displayname).replace('<d:collection/><c:calendar/>', resourceType);

  it('keeps a calendar whose name mentions trash or subscribed', async () => {
    mockFetch.mockResolvedValue({ status: 207, text: async () => propfind('trash pickup, subscribed') });

    const calendars = await fetchCalendars(account);

    expect(calendars).toHaveLength(1);
    expect(calendars[0].isSubscribed).toBe(false);
  });

  it('reads a subscription from its resource type', async () => {
    mockFetch.mockResolvedValue({
      status: 207,
      text: async () => propfindWithResourceType('Holidays', '<d:collection/><cs:subscribed/>'),
    });

    const [calendar] = await fetchCalendars(account);

    expect(calendar.isSubscribed).toBe(true);
  });

  it('skips deleted calendars and the trash bin', async () => {
    mockFetch.mockResolvedValueOnce({
      status: 207,
      text: async () => propfindWithResourceType('Old', '<d:collection/><c:calendar/><x1:deleted-calendar xmlns:x1="http://nextcloud.com/ns"/>'),
    });
    mockFetch.mockResolvedValueOnce({
      status: 207,
      text: async () => propfindWithResourceType('trashbin', '<d:collection/><x1:trash-bin xmlns:x1="http://nextcloud.com/ns"/>'),
    });

    expect(await fetchCalendars(account)).toEqual([]);
    expect(await fetchCalendars(account)).toEqual([]);
  });

  it('decodes XML entities in the display name', async () => {
    mockFetch.mockResolvedValue({ status: 207, text: async () => propfind('Calvin &amp; Hobbes') });

    const [cal] = await fetchCalendars(account);

    expect(cal.displayName).toBe('Calvin & Hobbes');
  });

  it('decodes the other escapes a name can carry', async () => {
    mockFetch.mockResolvedValue({
      status: 207,
      text: async () => propfind('caf&#233; &lt;perso&gt; &quot;2026&quot;'),
    });

    const [cal] = await fetchCalendars(account);

    expect(cal.displayName).toBe('café <perso> "2026"');
  });

  it('does not decode twice', async () => {
    mockFetch.mockResolvedValue({ status: 207, text: async () => propfind('A &amp;amp; B') });

    const [cal] = await fetchCalendars(account);

    expect(cal.displayName).toBe('A &amp; B');
  });

  it('falls back to the slug when the name is empty', async () => {
    mockFetch.mockResolvedValue({ status: 207, text: async () => propfind('') });

    const [cal] = await fetchCalendars(account);

    expect(cal.displayName).toBe('comics');
  });

  it('decodes an ampersand in a subscription source URL', async () => {
    mockFetch.mockResolvedValue({
      status: 207,
      text: async () => propfind(
        'Feed',
        '<cs:source><d:href>https://ics.example.com/f?a=1&amp;b=2</d:href></cs:source>',
      ),
    });

    const [cal] = await fetchCalendars(account);

    expect(cal.sourceUrl).toBe('https://ics.example.com/f?a=1&b=2');
  });

  it('reads the Nextcloud calendar-order', async () => {
    mockFetch.mockResolvedValue({
      status: 207,
      text: async () => propfind(
        'Work',
        '<x1:calendar-order xmlns:x1="http://apple.com/ns/ical/">3</x1:calendar-order>',
      ),
    });

    const [cal] = await fetchCalendars(account);

    expect(cal.order).toBe(3);
  });

  it('defaults the calendar-order to 0 when the server has none', async () => {
    mockFetch.mockResolvedValue({ status: 207, text: async () => propfind('Work') });

    const [cal] = await fetchCalendars(account);

    expect(cal.order).toBe(0);
  });

  it('flags a calendar owned by someone else as shared', async () => {
    mockFetch.mockResolvedValue({
      status: 207,
      text: async () => propfind('Team', '<oc:owner-principal xmlns:oc="http://owncloud.org/ns">principals/users/jane</oc:owner-principal>'),
    });

    const [cal] = await fetchCalendars(account);

    expect(cal.isShared).toBe(true);
  });

  it('does not flag own calendars or ones without an owner as shared', async () => {
    mockFetch.mockResolvedValueOnce({
      status: 207,
      text: async () => propfind('Mine', '<oc:owner-principal xmlns:oc="http://owncloud.org/ns">principals/users/john</oc:owner-principal>'),
    });
    mockFetch.mockResolvedValueOnce({ status: 207, text: async () => propfind('Feed') });

    const [mine] = await fetchCalendars(account);
    const [feed] = await fetchCalendars(account);

    expect(mine.isShared).toBe(false);
    expect(feed.isShared).toBe(false);
  });

  it('reads the component set with the cal: prefix Nextcloud actually sends', async () => {
    mockFetch.mockResolvedValue({
      status: 207,
      text: async () => propfind(
        'Tasks',
        '<cal:supported-calendar-component-set xmlns:cal="urn:ietf:params:xml:ns:caldav"><cal:comp name="VTODO"/></cal:supported-calendar-component-set>',
      ),
    });

    const [cal] = await fetchCalendars(account);

    expect(cal.supportsEvents).toBe(false);
    expect(cal.supportsTasks).toBe(true);
  });

  it('marks a calendar that supports VEVENT as event-capable', async () => {
    mockFetch.mockResolvedValue({
      status: 207,
      text: async () => propfind(
        'Personal',
        '<c:supported-calendar-component-set><c:comp name="VEVENT"/><c:comp name="VTODO"/></c:supported-calendar-component-set>',
      ),
    });

    const [cal] = await fetchCalendars(account);

    expect(cal.supportsEvents).toBe(true);
    expect(cal.supportsTasks).toBe(true);
  });

  it('marks a VTODO-only calendar as not event-capable', async () => {
    mockFetch.mockResolvedValue({
      status: 207,
      text: async () => propfind(
        'Tasks',
        '<c:supported-calendar-component-set><c:comp name="VTODO"/></c:supported-calendar-component-set>',
      ),
    });

    const [cal] = await fetchCalendars(account);

    expect(cal.supportsEvents).toBe(false);
  });

  it('marks a VEVENT-only calendar as not task-capable', async () => {
    mockFetch.mockResolvedValue({
      status: 207,
      text: async () => propfind(
        'Personal',
        '<c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set>',
      ),
    });

    const [cal] = await fetchCalendars(account);

    expect(cal.supportsEvents).toBe(true);
    expect(cal.supportsTasks).toBe(false);
  });

  it('keeps component support unknown when the component set is absent', async () => {
    mockFetch.mockResolvedValue({ status: 207, text: async () => propfind('Legacy') });

    const [cal] = await fetchCalendars(account);

    expect(cal.supportsEvents).toBeUndefined();
    expect(cal.supportsTasks).toBeUndefined();
  });

  it('still syncs events when task support is unknown and the server rejects VTODO', async () => {
    mockFetch.mockResolvedValue({ status: 207, text: async () => propfind('Legacy') });
    const [cal] = await fetchCalendars(account);

    const eventIcs = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:ev-1\r\nSUMMARY:Meeting\r\nDTSTART:20260815T090000Z\r\nDTEND:20260815T100000Z\r\nEND:VEVENT\r\nEND:VCALENDAR';
    mockFetch.mockImplementation((_url: string, opts: any) => {
      const body = opts.body as string;
      if (body.includes('name="VTODO"')) return Promise.resolve({ status: 400, text: async () => '' });
      const resp = `<d:response><d:href>/cal/ev-1.ics</d:href><d:propstat><d:prop><cal:calendar-data>${eventIcs}</cal:calendar-data></d:prop></d:propstat></d:response>`;
      return Promise.resolve({
        status: 207,
        text: async () => `<d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav">${resp}</d:multistatus>`,
      });
    });

    const events = await fetchEvents(
      account,
      cal,
      new Date('2026-01-01T00:00:00Z'),
      new Date('2026-12-31T00:00:00Z'),
    );

    expect(events.map((e) => e.uid)).toEqual(['ev-1']);
  });

  it('does not misclassify calendars of a subdirectory install containing the deck marker', async () => {
    const xml = `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:" xmlns:cs="http://calendarserver.org/ns/" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:response>
    <d:href>/app-generated--deck-demo/remote.php/dav/calendars/john/personal/</d:href>
    <d:propstat>
      <d:prop>
        <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
        <d:displayname>Personal</d:displayname>
        <cs:getctag>7</cs:getctag>
      </d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
  </d:response>
</d:multistatus>`;
    mockFetch.mockResolvedValue({ status: 207, text: async () => xml });

    const [cal] = await fetchCalendars(account);

    expect(cal.supportsEvents).toBeUndefined();
  });

  it('treats a Deck board calendar as not event-capable via its URI', async () => {
    const deckXml = `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:" xmlns:cs="http://calendarserver.org/ns/" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:response>
    <d:href>/remote.php/dav/calendars/john/app-generated--deck--board-3/</d:href>
    <d:propstat>
      <d:prop>
        <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
        <d:displayname>Roadmap</d:displayname>
        <cs:getctag>7</cs:getctag>
      </d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
  </d:response>
</d:multistatus>`;
    mockFetch.mockResolvedValue({ status: 207, text: async () => deckXml });

    const [cal] = await fetchCalendars(account);

    expect(cal.supportsEvents).toBe(false);
    expect(cal.supportsTasks).toBe(true);
  });

  const privilegeXml = (privileges: string) => `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:" xmlns:cs="http://calendarserver.org/ns/" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cal="urn:ietf:params:xml:ns:caldav">
  <d:response>
    <d:href>/remote.php/dav/calendars/john/contact_birthdays/</d:href>
    <d:propstat>
      <d:prop>
        <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
        <d:displayname>Contact birthdays</d:displayname>
        <d:current-user-privilege-set>${privileges}</d:current-user-privilege-set>
        <cs:getctag>2</cs:getctag>
      </d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
  </d:response>
</d:multistatus>`;

  it('marks a read-only generated calendar (write-properties only) as read-only', async () => {
    mockFetch.mockResolvedValue({
      status: 207,
      text: async () =>
        privilegeXml(
          '<d:privilege><d:write-properties/></d:privilege>' +
            '<d:privilege><d:read/></d:privilege>' +
            '<d:privilege><d:read-acl/></d:privilege>' +
            '<d:privilege><cal:read-free-busy/></d:privilege>',
        ),
    });

    const [cal] = await fetchCalendars(account);

    expect(cal.isReadOnly).toBe(true);
  });

  it('does not mark a writable calendar as read-only', async () => {
    mockFetch.mockResolvedValue({
      status: 207,
      text: async () =>
        privilegeXml(
          '<d:privilege><d:write/></d:privilege>' +
            '<d:privilege><d:write-properties/></d:privilege>' +
            '<d:privilege><d:write-content/></d:privilege>' +
            '<d:privilege><d:bind/></d:privilege>' +
            '<d:privilege><d:read/></d:privilege>',
        ),
    });

    const [cal] = await fetchCalendars(account);

    expect(cal.isReadOnly).toBe(false);
  });
});

describe('validateCredentials davUserId discovery', () => {
  const creds = { baseUrl: 'https://cloud.example.com', username: 'jdoe', appPassword: 'xxxx' };

  const principalXml = (href: string) =>
    `<d:multistatus xmlns:d="DAV:"><d:response><d:href>/remote.php/dav/</d:href><d:propstat><d:prop>` +
    `<d:current-user-principal><d:href>${href}</d:href></d:current-user-principal>` +
    `</d:prop></d:propstat></d:response></d:multistatus>`;
  const homeXml = (href: string) =>
    `<d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav"><d:response><d:href>/x</d:href><d:propstat><d:prop>` +
    `<cal:calendar-home-set><d:href>${href}</d:href></cal:calendar-home-set>` +
    `</d:prop></d:propstat></d:response></d:multistatus>`;

  it('returns the calendar-home segment (UUID) for an LDAP account', async () => {
    const uuid = '143A944C-B602-469F-BB9D-F4241F188524';
    mockFetch
      .mockResolvedValueOnce({ status: 207, ok: true, text: async () => principalXml('/remote.php/dav/principals/users/' + uuid + '/') })
      .mockResolvedValueOnce({ status: 207, ok: true, text: async () => homeXml('/remote.php/dav/calendars/' + uuid + '/') });

    const res = await validateCredentials(creds);

    expect(res.davUserId).toBe(uuid);
    expect(new URL(mockFetch.mock.calls[1][0]).pathname).toBe('/remote.php/dav/principals/users/' + uuid + '/');
  });

  it('returns the login name unchanged for a database account', async () => {
    mockFetch
      .mockResolvedValueOnce({ status: 207, ok: true, text: async () => principalXml('/remote.php/dav/principals/users/jdoe/') })
      .mockResolvedValueOnce({ status: 207, ok: true, text: async () => homeXml('/remote.php/dav/calendars/jdoe/') });

    const res = await validateCredentials(creds);

    expect(res.davUserId).toBe('jdoe');
  });

  it('falls back to the principal slug when calendar-home-set is not advertised', async () => {
    mockFetch
      .mockResolvedValueOnce({ status: 207, ok: true, text: async () => principalXml('/remote.php/dav/principals/users/jdoe/') })
      .mockResolvedValueOnce({ status: 207, ok: true, text: async () => '<d:multistatus xmlns:d="DAV:"></d:multistatus>' });

    const res = await validateCredentials(creds);

    expect(res.davUserId).toBe('jdoe');
  });

  it('falls back to the principal slug when the home PROPFIND errors', async () => {
    mockFetch
      .mockResolvedValueOnce({ status: 207, ok: true, text: async () => principalXml('/remote.php/dav/principals/users/jdoe/') })
      .mockResolvedValueOnce({ status: 500, ok: false, text: async () => '' });

    const res = await validateCredentials(creds);

    expect(res.davUserId).toBe('jdoe');
  });

  it('falls back to the login name when current-user-principal is not advertised', async () => {
    mockFetch
      .mockResolvedValueOnce({ status: 207, ok: true, text: async () => '<d:multistatus xmlns:d="DAV:"></d:multistatus>' })
      .mockResolvedValueOnce({ status: 207, ok: true, text: async () => '' });

    const res = await validateCredentials(creds);

    expect(res.davUserId).toBe('jdoe');
    expect(mockFetch.mock.calls[1][0]).toBe('https://cloud.example.com/remote.php/dav/principals/users/jdoe/');
  });

  it('resolves the principal against the origin on a subdirectory install', async () => {
    const uuid = 'ABCDEF';
    mockFetch
      .mockResolvedValueOnce({ status: 207, ok: true, text: async () => principalXml('/nextcloud/remote.php/dav/principals/users/' + uuid + '/') })
      .mockResolvedValueOnce({ status: 207, ok: true, text: async () => homeXml('/nextcloud/remote.php/dav/calendars/' + uuid + '/') });

    const res = await validateCredentials({ ...creds, baseUrl: 'https://cloud.example.com/nextcloud' });

    expect(res.davUserId).toBe(uuid);
    expect(mockFetch.mock.calls[1][0]).toBe('https://cloud.example.com/nextcloud/remote.php/dav/principals/users/' + uuid + '/');
  });
});

describe('Nextcloud installed in a subdirectory', () => {
  const subAccount: Account = {
    id: 'acc-2',
    displayName: 'Subfolder',
    baseUrl: 'https://cloud.example.com/nextcloud',
    username: 'john',
    appPassword: 'xxxx',
    davUserId: 'john',
  };
  const subCal: CalendarMeta = {
    id: 'cal-sub',
    accountId: 'acc-2',
    displayName: 'Personal',
    color: '#1976d2',
    ctag: '1',
    url: 'https://cloud.example.com/nextcloud/remote.php/dav/calendars/john/personal/',
    slug: 'personal',
  };

  it('syncCollection does not duplicate the subfolder in changed/deleted hrefs', async () => {
    const xml = `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:">
  <d:response>
    <d:href>/nextcloud/remote.php/dav/calendars/john/personal/a.ics</d:href>
    <d:propstat><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
  </d:response>
  <d:response>
    <d:href>/nextcloud/remote.php/dav/calendars/john/personal/gone.ics</d:href>
    <d:status>HTTP/1.1 404 Not Found</d:status>
  </d:response>
  <d:sync-token>http://sabre.io/ns/sync/1</d:sync-token>
</d:multistatus>`;
    mockFetch.mockResolvedValue({ status: 207, text: async () => xml });

    const res = await syncCollection(subAccount, subCal, undefined);

    expect(res.changed).toEqual(['https://cloud.example.com/nextcloud/remote.php/dav/calendars/john/personal/a.ics']);
    expect(res.deleted).toEqual(['https://cloud.example.com/nextcloud/remote.php/dav/calendars/john/personal/gone.ics']);
  });

  it('fetchCalendars builds the calendar url without duplicating the subfolder', async () => {
    const xml = `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:" xmlns:cs="http://calendarserver.org/ns/" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:response>
    <d:href>/nextcloud/remote.php/dav/calendars/john/personal/</d:href>
    <d:propstat>
      <d:prop>
        <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
        <d:displayname>Personal</d:displayname>
        <cs:getctag>42</cs:getctag>
      </d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
  </d:response>
</d:multistatus>`;
    mockFetch.mockResolvedValue({ status: 207, text: async () => xml });

    const [cal] = await fetchCalendars(subAccount);

    expect(cal.url).toBe('https://cloud.example.com/nextcloud/remote.php/dav/calendars/john/personal/');
  });

  it('fetchEventsByHrefs builds event hrefs without duplicating the subfolder', async () => {
    const ics = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a\r\nSUMMARY:a\r\nDTSTART:20260615T090000Z\r\nDTEND:20260615T100000Z\r\nEND:VEVENT\r\nEND:VCALENDAR';
    const xml = `<d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav"><d:response><d:href>/nextcloud/remote.php/dav/calendars/john/personal/a.ics</d:href><d:propstat><d:prop><cal:calendar-data>${ics}</cal:calendar-data></d:prop></d:propstat></d:response></d:multistatus>`;
    mockFetch.mockResolvedValue({ status: 207, text: async () => xml });

    const { events } = await fetchEventsByHrefs(
      subAccount, subCal,
      ['https://cloud.example.com/nextcloud/remote.php/dav/calendars/john/personal/a.ics'],
      new Date('2026-01-01T00:00:00Z'), new Date('2026-12-31T00:00:00Z'),
    );

    expect(events[0].href).toBe('https://cloud.example.com/nextcloud/remote.php/dav/calendars/john/personal/a.ics');
  });

  it('fetchEventsByHrefs keeps the subfolder in multiget request hrefs (#351)', async () => {
    mockFetch.mockResolvedValue({
      status: 207,
      text: async () => '<d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav"></d:multistatus>',
    });

    await fetchEventsByHrefs(
      subAccount, subCal,
      ['https://cloud.example.com/nextcloud/remote.php/dav/calendars/john/personal/a.ics'],
      new Date('2026-01-01T00:00:00Z'), new Date('2026-12-31T00:00:00Z'),
    );

    const body = mockFetch.mock.calls[0][1].body as string;
    expect(body).toContain('<d:href>/nextcloud/remote.php/dav/calendars/john/personal/a.ics</d:href>');
  });
});

describe('fetchEvents — subscribed feed with unstable UIDs', () => {
  const subscribed: CalendarMeta = {
    ...targetCalendar,
    id: 'cal-abfuhr',
    isSubscribed: true,
    sourceUrl: 'https://feed.example.com/abfuhrkalender?format=ical',
  };

  const range = { s: new Date('2026-09-01T00:00:00Z'), e: new Date('2026-09-30T00:00:00Z') };

  const feed = (uidPrefix: string) => [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    `UID:${uidPrefix}a12`,
    'DTSTART;VALUE=DATE:20260902',
    'LOCATION:Ebertstr. 11',
    'SUMMARY:Gelbe Tonne',
    'END:VEVENT',
    'BEGIN:VEVENT',
    `UID:${uidPrefix}b4a`,
    'DTSTART;VALUE=DATE:20260904',
    'LOCATION:Ebertstr. 11',
    'SUMMARY:Graue Tonne',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const fetchWith = async (uidPrefix: string) => {
    mockFetch.mockResolvedValue({ ok: true, status: 200, text: async () => feed(uidPrefix) });
    return fetchEvents(account, subscribed, range.s, range.e);
  };

  it('gives the same event the same uid across two fetches', async () => {
    const first = await fetchWith('6a970d02d');
    const second = await fetchWith('6a97138fe');

    expect(first).toHaveLength(2);
    expect(second).toHaveLength(2);
    expect(second.map((e) => e.uid)).toEqual(first.map((e) => e.uid));
  });

  it('drops the feed uid rather than passing it through', async () => {
    const [first] = await fetchWith('6a970d02d');
    expect(first.uid).not.toBe('6a970d02da12');
    expect(first.uid).toMatch(/^sub-[0-9a-f]{16}$/);
  });

  it('still separates two entries that fall on different days', async () => {
    const events = await fetchWith('6a970d02d');
    expect(new Set(events.map((e) => e.uid)).size).toBe(2);
  });

  it('separates two entries that differ only by title', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => [
        'BEGIN:VCALENDAR', 'VERSION:2.0',
        'BEGIN:VEVENT', 'UID:x1', 'DTSTART;VALUE=DATE:20260902', 'SUMMARY:Gelbe Tonne', 'END:VEVENT',
        'BEGIN:VEVENT', 'UID:x2', 'DTSTART;VALUE=DATE:20260902', 'SUMMARY:Blaue Tonne', 'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'),
    });
    const events = await fetchEvents(account, subscribed, range.s, range.e);
    expect(events).toHaveLength(2);
    expect(new Set(events.map((e) => e.uid)).size).toBe(2);
  });

  it('rejects a 200 HTML body (share page link stored as cs:source)', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => '<!DOCTYPE html><html><head><title>Calendar</title></head><body></body></html>',
    });
    await expect(fetchEvents(account, subscribed, range.s, range.e))
      .rejects.toThrow(/fetchSubscribed/);
  });

  it('rejects an error status instead of treating the calendar as synced', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 404, text: async () => '' });
    await expect(fetchEvents(account, subscribed, range.s, range.e))
      .rejects.toThrow(/fetchSubscribed HTTP 404/);
  });

  it('accepts a feed that starts with a UTF-8 BOM or leading whitespace', async () => {
    const ics = [
      'BEGIN:VCALENDAR', 'VERSION:2.0',
      'BEGIN:VEVENT', 'UID:b1', 'DTSTART;VALUE=DATE:20260902', 'SUMMARY:Gelbe Tonne', 'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    mockFetch.mockResolvedValue({ ok: true, status: 200, text: async () => '\uFEFF  ' + ics });
    const events = await fetchEvents(account, subscribed, range.s, range.e);
    expect(events).toHaveLength(1);
  });

  it('sends the account credentials only for a same-origin feed URL', async () => {
    const privateSource: CalendarMeta = {
      ...subscribed,
      sourceUrl: 'https://cloud.example.com/remote.php/dav/public-calendars/token?export',
    };
    mockFetch.mockResolvedValue({ ok: true, status: 200, text: async () => feed('p1') });
    await fetchEvents(account, privateSource, range.s, range.e);
    expect(mockFetch).toHaveBeenLastCalledWith(
      'https://cloud.example.com/remote.php/dav/public-calendars/token?export',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Basic ' + Buffer.from('john:xxxx').toString('base64') }),
      }),
    );
  });

  it('does not leak credentials to a third-party feed host', async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 200, text: async () => feed('e1') });
    await fetchEvents(account, subscribed, range.s, range.e);
    const [, init] = mockFetch.mock.calls.at(-1)!;
    expect(init.headers?.Authorization).toBeUndefined();
  });

  const feedResponse = (
    status: number,
    body: string,
    headers: Record<string, string> = {},
  ) => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
    headers: {
      forEach: (callback: (value: string, key: string) => void) => {
        for (const [key, value] of Object.entries(headers)) callback(value, key);
      },
    },
  });

  it('replays validators and reuses the cached feed on a 304', async () => {
    mockFetch.mockResolvedValueOnce(feedResponse(200, feed('c1'), {
      etag: '"feed-1"',
      'last-modified': 'Tue, 01 Dec 2026 10:00:00 GMT',
    }));
    const first = await fetchEvents(account, subscribed, range.s, range.e);

    mockFetch.mockResolvedValueOnce(feedResponse(304, ''));
    const second = await fetchEvents(account, subscribed, range.s, range.e);

    const [, conditionalInit] = mockFetch.mock.calls[1];
    expect(conditionalInit.headers).toEqual(expect.objectContaining({
      'If-None-Match': '"feed-1"',
      'If-Modified-Since': 'Tue, 01 Dec 2026 10:00:00 GMT',
    }));
    expect(second.map((event) => event.uid)).toEqual(first.map((event) => event.uid));
    expect(second.map((event) => event.summary)).toEqual(first.map((event) => event.summary));
  });

  it('replaces the validators after a full 200 response', async () => {
    mockFetch.mockResolvedValueOnce(feedResponse(200, feed('c1'), { etag: '"feed-1"' }));
    await fetchEvents(account, subscribed, range.s, range.e);

    mockFetch.mockResolvedValueOnce(feedResponse(200, feed('c2'), { etag: '"feed-2"' }));
    const refreshed = await fetchEvents(account, subscribed, range.s, range.e);

    mockFetch.mockResolvedValueOnce(feedResponse(304, ''));
    const reused = await fetchEvents(account, subscribed, range.s, range.e);

    const [, secondInit] = mockFetch.mock.calls[1];
    const [, thirdInit] = mockFetch.mock.calls[2];
    expect(secondInit.headers['If-None-Match']).toBe('"feed-1"');
    expect(thirdInit.headers['If-None-Match']).toBe('"feed-2"');
    expect(reused.map((event) => event.summary)).toEqual(refreshed.map((event) => event.summary));
  });

  it('stops caching a feed that answers with no-store', async () => {
    mockFetch.mockResolvedValueOnce(feedResponse(200, feed('c1'), { etag: '"feed-1"' }));
    await fetchEvents(account, subscribed, range.s, range.e);

    mockFetch.mockResolvedValueOnce(feedResponse(200, feed('c2'), {
      etag: '"feed-2"',
      'cache-control': 'private, no-store',
    }));
    await fetchEvents(account, subscribed, range.s, range.e);

    mockFetch.mockResolvedValueOnce(feedResponse(200, feed('c3'), { etag: '"feed-3"' }));
    await fetchEvents(account, subscribed, range.s, range.e);

    const [, secondInit] = mockFetch.mock.calls[1];
    const [, thirdInit] = mockFetch.mock.calls[2];
    expect(secondInit.headers['If-None-Match']).toBe('"feed-1"');
    expect(thirdInit.headers['If-None-Match']).toBeUndefined();
    expect(thirdInit.headers['If-Modified-Since']).toBeUndefined();
  });

  it('does not cache a body rejected as non-ICS', async () => {
    mockFetch.mockResolvedValueOnce(feedResponse(200, '<!DOCTYPE html><html></html>', { etag: '"bad-feed"' }));
    await expect(fetchEvents(account, subscribed, range.s, range.e)).rejects.toThrow(/fetchSubscribed/);

    mockFetch.mockResolvedValueOnce(feedResponse(200, feed('fixed'), { etag: '"fixed-feed"' }));
    await fetchEvents(account, subscribed, range.s, range.e);

    const [, secondInit] = mockFetch.mock.calls[1];
    expect(secondInit.headers['If-None-Match']).toBeUndefined();
  });

  it('does not cache a truncated feed', async () => {
    mockFetch.mockResolvedValueOnce(feedResponse(200, feed('c1').replace('END:VCALENDAR', ''), { etag: '"cut"' }));
    await fetchEvents(account, subscribed, range.s, range.e);

    mockFetch.mockResolvedValueOnce(feedResponse(200, feed('c1'), { etag: '"full"' }));
    await fetchEvents(account, subscribed, range.s, range.e);

    const [, secondInit] = mockFetch.mock.calls[1];
    expect(secondInit.headers['If-None-Match']).toBeUndefined();
  });

  it('does not share a same-origin feed cache between accounts', async () => {
    const privateSource: CalendarMeta = {
      ...subscribed,
      sourceUrl: 'https://cloud.example.com/remote.php/dav/public-calendars/token?export',
    };
    const otherAccount: Account = {
      ...account,
      id: 'acc-2',
      username: 'jane',
    };

    mockFetch.mockResolvedValueOnce(feedResponse(200, feed('p1'), { etag: '"private-1"' }));
    await fetchEvents(account, privateSource, range.s, range.e);

    mockFetch.mockResolvedValueOnce(feedResponse(200, feed('p2'), { etag: '"private-2"' }));
    await fetchEvents(otherAccount, privateSource, range.s, range.e);

    mockFetch.mockResolvedValueOnce(feedResponse(304, ''));
    await fetchEvents(account, privateSource, range.s, range.e);

    const [, otherAccountInit] = mockFetch.mock.calls[1];
    const [, firstAccountAgainInit] = mockFetch.mock.calls[2];
    expect(otherAccountInit.headers['If-None-Match']).toBeUndefined();
    expect(firstAccountAgainInit.headers['If-None-Match']).toBe('"private-1"');
  });
});

describe('buildEventHref', () => {
  it('encodes UIDs with reserved URL characters', () => {
    const href = buildEventHref(targetCalendar, 'uid-with@host:part');
    expect(href).toBe(
      'https://cloud.example.com/remote.php/dav/calendars/john/work/uid-with%40host%3Apart.ics',
    );
  });

  it('leaves plain UUID UIDs unchanged', () => {
    const href = buildEventHref(targetCalendar, 'plain-uid-123');
    expect(href).toBe(
      'https://cloud.example.com/remote.php/dav/calendars/john/work/plain-uid-123.ics',
    );
  });
});

describe('putEvent', () => {
  it('PUTs the ICS body to <calendar.url><uid>.ics with a text/calendar content type', async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 201 });
    const ics = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:new-uid\r\nEND:VEVENT\r\nEND:VCALENDAR';
    await putEvent(account, targetCalendar, 'new-uid', ics);
    expect(mockFetch).toHaveBeenCalledWith(
      'https://cloud.example.com/remote.php/dav/calendars/john/work/new-uid.ics',
      expect.objectContaining({
        method: 'PUT',
        body: ics,
        headers: expect.objectContaining({ 'Content-Type': 'text/calendar; charset=utf-8' }),
      })
    );
  });

  it('throws on error status', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 412, text: () => Promise.resolve('') });
    await expect(putEvent(account, targetCalendar, 'u', 'ics')).rejects.toThrow('putEvent HTTP 412');
  });
});

describe('findFileHrefById', () => {
  const searchResult = (href: string) => `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">
  <d:response>
    <d:href>${href}</d:href>
    <d:propstat><d:prop><oc:fileid>12</oc:fileid></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
  </d:response>
</d:multistatus>`;

  it('searches the account files by file id and returns the absolute file URL', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 207,
      text: () => Promise.resolve(searchResult('/remote.php/dav/files/john/Documents/Q4%20report.pdf')),
    });
    await expect(findFileHrefById(account, '12')).resolves.toBe(
      'https://cloud.example.com/remote.php/dav/files/john/Documents/Q4%20report.pdf'
    );
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe('https://cloud.example.com/remote.php/dav/');
    expect(init.method).toBe('SEARCH');
    expect(init.body).toContain('<d:href>/files/john</d:href>');
    expect(init.body).toMatch(/<oc:fileid\/><\/d:prop><d:literal>12<\/d:literal>/);
  });

  it('keeps the subdirectory of a Nextcloud installed below the domain root', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 207,
      text: () => Promise.resolve(searchResult('/nextcloud/remote.php/dav/files/john/a.pdf')),
    });
    const subAccount: Account = { ...account, baseUrl: 'https://cloud.example.com/nextcloud' };
    await expect(findFileHrefById(subAccount, '12')).resolves.toBe(
      'https://cloud.example.com/nextcloud/remote.php/dav/files/john/a.pdf'
    );
    expect(mockFetch.mock.calls[0][0]).toBe('https://cloud.example.com/nextcloud/remote.php/dav/');
  });

  it('returns undefined when no file of the account has this id', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 207,
      text: () => Promise.resolve('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"/>'),
    });
    await expect(findFileHrefById(account, '12')).resolves.toBeUndefined();
  });
});

describe('conditional event writes', () => {
  const href = 'https://cloud.example.com/remote.php/dav/calendars/john/personal/lunch.ics';
  const headersOf = (headers: Record<string, string>) => new Map(Object.entries(headers));

  it.each([
    ['a strong ETag', '"v1"', '"v1"'],
    ['a weak ETag', 'W/"v1"', undefined],
    ['no ETag', undefined, undefined],
  ])('reads an event with %s', async (_name, etag, expected) => {
    mockFetch.mockResolvedValueOnce({
      ok: true, status: 200, text: async () => 'BEGIN:VCALENDAR', headers: headersOf(etag ? { etag } : {}),
    });

    await expect(fetchEventResource(account, href)).resolves.toEqual({ ics: 'BEGIN:VCALENDAR', etag: expected });
    expect(mockFetch.mock.calls.at(-1)![1].headers['Accept-Encoding']).toBe('identity');
  });

  it('sends If-Match only when an ETag is known', async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 204, text: async () => '', headers: headersOf({}) });

    await updateEvent(account, href, 'ICS', '"v1"');
    expect(mockFetch.mock.calls.at(-1)![1].headers['If-Match']).toBe('"v1"');

    await updateEvent(account, href, 'ICS');
    expect(mockFetch.mock.calls.at(-1)![1].headers).not.toHaveProperty('If-Match');
  });
});
