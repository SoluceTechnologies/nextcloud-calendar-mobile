import { syncCalendarDelta, syncEvents } from '../../src/database/sync';
import { markPending, pendingKeys, releasePending } from '../../src/database/pendingWrites';
import { syncCollection, fetchEvents, fetchEventsByHrefs, fetchEventsForCalendars } from '../../src/services/nextcloud/caldav';
import { getDatabaseInstance } from '../../src/database/DatabaseProvider';
import { storage } from '../../src/storage';
import type { Account, CalendarMeta, CalendarEvent } from '../../src/types';

jest.mock('../../src/services/nextcloud/caldav');
jest.mock('../../src/database/DatabaseProvider');
jest.mock('../../src/database/utils/safeTransaction', () => ({
  safeWrite: (_db: unknown, fn: () => Promise<unknown>) => fn(),
}));

const mockSyncCollection = syncCollection as jest.Mock;
const mockFetchEvents = fetchEvents as jest.Mock;
const mockFetchByHrefs = fetchEventsByHrefs as jest.Mock;
const mockFetchForCalendars = fetchEventsForCalendars as jest.Mock;
const mockGetDb = getDatabaseInstance as jest.Mock;

const account: Account = {
  id: 'acc-1',
  displayName: 'Work',
  baseUrl: 'https://cloud.example.com',
  username: 'john',
  appPassword: 'xxxx',
  davUserId: 'john',
};

const calendar: CalendarMeta = {
  id: 'https://cloud.example.com/remote.php/dav/calendars/john/work/',
  accountId: 'acc-1',
  displayName: 'Work',
  color: '#ff0000',
  ctag: '1',
  url: 'https://cloud.example.com/remote.php/dav/calendars/john/work/',
  slug: 'work',
};

const keyOf = (uid: string, cal: CalendarMeta = calendar) =>
  `${account.id}|${cal.id}|${uid}`;

function defaultWindowStart() {
  const d = new Date();
  d.setHours(9, 0, 0, 0);
  return d.getTime();
}

function makeRow(href: string, start?: number, end?: number) {
  const s = start ?? defaultWindowStart();
  const e = end ?? s + 3600 * 1000;
  return {
    href,
    uid: `${href}-uid`,
    accountId: account.id,
    calendarId: calendar.id,
    start: s,
    end: e,
    prepareDestroyPermanently: jest.fn(() => ({ _op: 'del', href })),
    prepareUpdate: jest.fn(() => ({ _op: 'upd', href })),
  };
}

function evt(href: string): CalendarEvent {
  return {
    uid: `${href}-uid`,
    href,
    calendarId: calendar.id,
    accountId: account.id,
    summary: 's',
    allDay: false,
    color: '#fff',
    dtstart: new Date(defaultWindowStart()),
    dtend: new Date(defaultWindowStart() + 3600 * 1000),
    isRecurring: false,
  } as CalendarEvent;
}

/**
 * A row mirroring exactly what writeEvent would have persisted for `ev`,
 * so eventUnchanged can recognize the content as identical.
 */
function fullRow(ev: CalendarEvent) {
  return {
    href: ev.href,
    accountId: ev.accountId,
    calendarId: ev.calendarId,
    uid: ev.uid,
    summary: ev.summary,
    description: undefined,
    location: undefined,
    start: ev.dtstart.getTime(),
    end: ev.dtend.getTime(),
    allDay: ev.allDay,
    color: ev.color,
    attendees: '[]',
    organizerEmail: undefined,
    talkUrl: undefined,
    isRecurring: ev.isRecurring,
    rrule: undefined,
    recurrenceId: undefined,
    alarms: undefined,
    isTask: false,
    prepareDestroyPermanently: jest.fn(() => ({ _op: 'del', uid: ev.uid })),
    prepareUpdate: jest.fn(() => ({ _op: 'upd', uid: ev.uid })),
  };
}

/** Shape returned by fetchEventsForCalendars: per-calendar partial success. */
function outcome(
  events: CalendarEvent[],
  syncedCalendarIds: string[] = [calendar.id],
  failures: unknown[] = [],
) {
  return { events, syncedCalendarIds, failures };
}

function makeDb(opts: { calendarRow?: any; eventRows?: any[] }) {
  const eventRows = opts.eventRows ?? [];
  const calendarRows = opts.calendarRow ? [opts.calendarRow] : [];
  const batch = jest.fn(async () => {});
  const prepareCreate = jest.fn(() => ({ _op: 'create' }));
  const eventsCol = {
    query: jest.fn(() => ({ fetch: jest.fn(async () => eventRows) })),
    prepareCreate,
  };
  const calendarsCol = {
    query: jest.fn(() => ({ fetch: jest.fn(async () => calendarRows) })),
  };
  const db = {
    get: jest.fn((table: string) => (table === 'events' ? eventsCol : calendarsCol)),
    write: jest.fn(async (fn: () => Promise<unknown>) => fn()),
    batch,
  };
  return { db, batch, prepareCreate };
}

const noTokenRow = () => ({ syncToken: undefined, expandedCenter: undefined, prepareUpdate: jest.fn(() => ({ _op: 'upd' })) });
const tokenRow = () => ({ syncToken: 'tok', expandedCenter: Date.now(), prepareUpdate: jest.fn(() => ({ _op: 'upd' })) });

beforeEach(() => {
  jest.clearAllMocks();
  storage.clearAll();
  storage.set(`expansion_zone|${account.id}|${calendar.id}`, Intl.DateTimeFormat().resolvedOptions().timeZone);
  while (pendingKeys().size > 0) releasePending([...pendingKeys()]);
});

describe('syncCalendarDelta — non-destructive guards', () => {
  it('throws and writes nothing when the first-sync window fetch fails', async () => {
    mockSyncCollection.mockResolvedValue({ changed: ['h1', 'h2'], deleted: [], newToken: 't2', reset: false });
    mockFetchEvents.mockRejectedValue(new Error('fetchEvents HTTP 500'));
    const existing = [makeRow('h1'), makeRow('h2')];
    const { db, batch } = makeDb({ calendarRow: noTokenRow(), eventRows: existing });
    mockGetDb.mockReturnValue(db);

    await expect(syncCalendarDelta(account, calendar)).rejects.toThrow(/fetchEvents/);

    expect(batch).not.toHaveBeenCalled();
    existing.forEach((r) => expect(r.prepareDestroyPermanently).not.toHaveBeenCalled());
  });

  it('bounds the first sync to the expansion window instead of multigetting history', async () => {
    mockSyncCollection.mockResolvedValue({ changed: ['h1', 'h2', 'h3'], deleted: [], newToken: 't2', reset: false });
    mockFetchEvents.mockResolvedValue([evt('h1'), evt('h2')]);
    const { db, batch, prepareCreate } = makeDb({ calendarRow: noTokenRow(), eventRows: [] });
    mockGetDb.mockReturnValue(db);

    await syncCalendarDelta(account, calendar);

    expect(mockFetchByHrefs).not.toHaveBeenCalled();
    expect(mockFetchEvents).toHaveBeenCalledTimes(1);
    const [, , rangeStart, rangeEnd] = mockFetchEvents.mock.calls[0];
    expect(rangeEnd.getTime() - rangeStart.getTime()).toBeGreaterThan(300 * 24 * 3600 * 1000);
    expect(prepareCreate).toHaveBeenCalledTimes(2);
    expect(batch).toHaveBeenCalled();
  });

  it('ignores the stored token when a full sync is requested', async () => {
    mockSyncCollection.mockResolvedValue({ changed: [], deleted: [], newToken: 't2', reset: false });
    mockFetchEvents.mockResolvedValue([evt('h1')]);
    const { db } = makeDb({ calendarRow: tokenRow(), eventRows: [] });
    mockGetDb.mockReturnValue(db);

    await syncCalendarDelta(account, calendar, true);

    expect(mockSyncCollection).toHaveBeenCalledWith(account, calendar, '');
    expect(mockFetchEvents).toHaveBeenCalledTimes(1);
  });

  it('keeps the multiget path for a token-backed delta sync', async () => {
    mockSyncCollection.mockResolvedValue({ changed: ['h1'], deleted: [], newToken: 't2', reset: false });
    mockFetchByHrefs.mockResolvedValue({ events: [evt('h1')], returnedHrefs: new Set(['h1']) });
    const { db, batch } = makeDb({ calendarRow: tokenRow(), eventRows: [] });
    mockGetDb.mockReturnValue(db);

    await syncCalendarDelta(account, calendar);

    expect(mockFetchByHrefs).toHaveBeenCalledTimes(1);
    expect(mockFetchEvents).not.toHaveBeenCalled();
    expect(batch).toHaveBeenCalled();
  });

  it('does NOT delete when a delta sync multiget returns fewer objects than expected', async () => {
    mockSyncCollection.mockResolvedValue({ changed: ['h1', 'h2'], deleted: ['h3'], newToken: 't2', reset: false });
    mockFetchByHrefs.mockResolvedValue({ events: [evt('h1')], returnedHrefs: new Set(['h1']) });
    const h1 = makeRow('h1');
    const h2 = makeRow('h2');
    const h3 = makeRow('h3');
    const { db, batch, prepareCreate } = makeDb({ calendarRow: tokenRow(), eventRows: [h1, h2, h3] });
    mockGetDb.mockReturnValue(db);

    await expect(syncCalendarDelta(account, calendar)).rejects.toThrow(/multiget/);

    expect(batch).not.toHaveBeenCalled();
    [h1, h2, h3].forEach((r) => expect(r.prepareDestroyPermanently).not.toHaveBeenCalled());
    expect(prepareCreate).not.toHaveBeenCalled();
  });

  it('first sync: an authoritative empty window clears in-window stale rows', async () => {
    mockSyncCollection.mockResolvedValue({ changed: [], deleted: [], newToken: 't2', reset: false });
    mockFetchEvents.mockResolvedValue([]);
    const existing = [makeRow('h1')];
    const { db, batch } = makeDb({ calendarRow: noTokenRow(), eventRows: existing });
    mockGetDb.mockReturnValue(db);

    await syncCalendarDelta(account, calendar);

    expect(existing[0].prepareDestroyPermanently).toHaveBeenCalled();
    expect(batch).toHaveBeenCalled();
  });

  it('first sync: keeps out-of-window rows and drops in-window rows the server no longer has', async () => {
    mockSyncCollection.mockResolvedValue({ changed: [], deleted: [], newToken: 't2', reset: false });
    mockFetchEvents.mockResolvedValue([evt('h1')]);
    const staleIn = makeRow('h-stale');
    const staleOut = makeRow(
      'h-out',
      new Date('2019-01-01T00:00:00Z').getTime(),
      new Date('2019-01-01T01:00:00Z').getTime(),
    );
    const { db, batch } = makeDb({ calendarRow: noTokenRow(), eventRows: [staleIn, staleOut] });
    mockGetDb.mockReturnValue(db);

    await syncCalendarDelta(account, calendar);

    expect(staleIn.prepareDestroyPermanently).toHaveBeenCalled();
    expect(staleOut.prepareDestroyPermanently).not.toHaveBeenCalled();
    expect(batch).toHaveBeenCalled();
  });

  it('first sync unchanged: writes nothing but the token (no delete/update/create)', async () => {
    mockSyncCollection.mockResolvedValue({ changed: [], deleted: [], newToken: 't2', reset: false });
    mockFetchEvents.mockResolvedValue([evt('h1')]);
    const same = makeRow('h1') as ReturnType<typeof makeRow> & { summary: string; color: string; allDay: boolean };
    same.summary = 's';
    same.color = '#fff';
    same.allDay = false;
    const { db, batch, prepareCreate } = makeDb({ calendarRow: noTokenRow(), eventRows: [same] });
    mockGetDb.mockReturnValue(db);

    await syncCalendarDelta(account, calendar);

    expect(same.prepareDestroyPermanently).not.toHaveBeenCalled();
    expect(same.prepareUpdate).not.toHaveBeenCalled();
    expect(prepareCreate).not.toHaveBeenCalled();
    expect(batch).toHaveBeenCalledTimes(1);
  });

  it('token reset retry: takes the full reconciliation path (stale rows dropped)', async () => {
    mockSyncCollection
      .mockResolvedValueOnce({ changed: [], deleted: [], newToken: undefined, reset: true })
      .mockResolvedValueOnce({ changed: ['h1'], deleted: [], newToken: 't3', reset: false });
    mockFetchEvents.mockResolvedValue([evt('h1')]);
    const stale = makeRow('h-stale');
    const row = tokenRow();
    const { db, batch } = makeDb({ calendarRow: row, eventRows: [stale] });
    mockGetDb.mockReturnValue(db);

    await syncCalendarDelta(account, calendar);

    expect(mockSyncCollection).toHaveBeenCalledTimes(2);
    expect(mockFetchEvents).toHaveBeenCalled();
    expect(mockFetchByHrefs).not.toHaveBeenCalled();
    expect(stale.prepareDestroyPermanently).toHaveBeenCalled();
    expect(batch).toHaveBeenCalled();
  });

  it('first sync reconcile: refreshes in-window rows and stores the new token', async () => {
    mockSyncCollection.mockResolvedValue({ changed: [], deleted: [], newToken: 't2', reset: false });
    mockFetchEvents.mockResolvedValue([evt('h1'), evt('h2')]);
    const h1old = makeRow('h1');
    const h3stale = makeRow('h3');
    const row = noTokenRow();
    const { db, batch, prepareCreate } = makeDb({ calendarRow: row, eventRows: [h1old, h3stale] });
    mockGetDb.mockReturnValue(db);

    await syncCalendarDelta(account, calendar);

    expect(h1old.prepareDestroyPermanently).not.toHaveBeenCalled();
    expect(h1old.prepareUpdate).toHaveBeenCalled();
    expect(h3stale.prepareDestroyPermanently).toHaveBeenCalled();
    expect(prepareCreate).toHaveBeenCalledTimes(1);
    expect(row.prepareUpdate).toHaveBeenCalled();
    expect(batch).toHaveBeenCalled();
  });

  it('incremental: deletes explicit removals + updates fetched in place, leaves untouched hrefs intact', async () => {
    mockSyncCollection.mockResolvedValue({ changed: ['h1'], deleted: ['h2'], newToken: 't3', reset: false });
    mockFetchByHrefs.mockResolvedValue({ events: [evt('h1')], returnedHrefs: new Set(['h1']) });
    const h1old = makeRow('h1');
    const h2gone = makeRow('h2');
    const h9other = makeRow('h9');
    const { db, prepareCreate } = makeDb({ calendarRow: tokenRow(), eventRows: [h1old, h2gone, h9other] });
    mockGetDb.mockReturnValue(db);

    await syncCalendarDelta(account, calendar);

    expect(h1old.prepareUpdate).toHaveBeenCalled();
    expect(h1old.prepareDestroyPermanently).not.toHaveBeenCalled();
    expect(h2gone.prepareDestroyPermanently).toHaveBeenCalled();
    expect(h9other.prepareDestroyPermanently).not.toHaveBeenCalled();
    expect(prepareCreate).not.toHaveBeenCalled();
  });

  it('writes a recurring event changed remotely (one href expands to several occurrences)', async () => {
    mockSyncCollection.mockResolvedValue({ changed: ['h1'], deleted: [], newToken: 't4', reset: false });
    const occ1 = evt('h1');
    const occ2 = { ...evt('h1'), uid: 'h1-uid_occ_2' };
    mockFetchByHrefs.mockResolvedValue({ events: [occ1, occ2], returnedHrefs: new Set(['h1']) });
    const { db, batch, prepareCreate } = makeDb({ calendarRow: tokenRow(), eventRows: [] });
    mockGetDb.mockReturnValue(db);

    await syncCalendarDelta(account, calendar);

    expect(prepareCreate).toHaveBeenCalledTimes(2);
    expect(batch).toHaveBeenCalled();
  });

  it('deletes rows of a returned object that yields no in-horizon occurrence', async () => {
    mockSyncCollection.mockResolvedValue({ changed: ['h1'], deleted: [], newToken: 't5', reset: false });
    mockFetchByHrefs.mockResolvedValue({ events: [], returnedHrefs: new Set(['h1']) });
    const h1 = makeRow('h1');
    const h9 = makeRow('h9');
    const { db, batch } = makeDb({ calendarRow: tokenRow(), eventRows: [h1, h9] });
    mockGetDb.mockReturnValue(db);

    await syncCalendarDelta(account, calendar);

    expect(h1.prepareDestroyPermanently).toHaveBeenCalled();
    expect(h9.prepareDestroyPermanently).not.toHaveBeenCalled();
    expect(batch).toHaveBeenCalled();
  });

  it('protects a pending local row while applying the rest of a delta batch', async () => {
    mockSyncCollection.mockResolvedValue({ changed: ['h1', 'h2'], deleted: [], newToken: 't6', reset: false });
    mockFetchByHrefs.mockImplementation(async () => {
      markPending([keyOf('h1-uid')]);
      return { events: [evt('h1'), evt('h2')], returnedHrefs: new Set(['h1', 'h2']) };
    });
    const h1 = makeRow('h1');
    const row = tokenRow();
    const { db, batch, prepareCreate } = makeDb({ calendarRow: row, eventRows: [h1] });
    mockGetDb.mockReturnValue(db);

    await syncCalendarDelta(account, calendar);

    expect(h1.prepareDestroyPermanently).not.toHaveBeenCalled();
    expect(prepareCreate).toHaveBeenCalledTimes(1);
    expect(batch).toHaveBeenCalled();
    expect(row.prepareUpdate).toHaveBeenCalled();
  });

  it('keeps a pending local row through a first-sync reconcile', async () => {
    mockSyncCollection.mockResolvedValue({ changed: [], deleted: [], newToken: 't6', reset: false });
    mockFetchEvents.mockImplementation(async () => {
      markPending([keyOf('h-local-uid')]);
      return [evt('h1')];
    });
    const orphan = makeRow('h-local');
    const row = noTokenRow();
    const { db, batch, prepareCreate } = makeDb({ calendarRow: row, eventRows: [orphan] });
    mockGetDb.mockReturnValue(db);

    await syncCalendarDelta(account, calendar);

    expect(orphan.prepareDestroyPermanently).not.toHaveBeenCalled();
    expect(prepareCreate).toHaveBeenCalledTimes(1);
    expect(batch).toHaveBeenCalled();
    expect(row.prepareUpdate).toHaveBeenCalled();
  });
});

describe('syncCalendarDelta — in-place diff', () => {
  it('writes nothing but the token when the re-fetched object is unchanged', async () => {
    mockSyncCollection.mockResolvedValue({ changed: ['h1'], deleted: [], newToken: 't2', reset: false });
    const ev = evt('h1');
    mockFetchByHrefs.mockResolvedValue({ events: [ev], returnedHrefs: new Set(['h1']) });
    const row = fullRow(ev);
    const { db, batch, prepareCreate } = makeDb({ calendarRow: tokenRow(), eventRows: [row] });
    mockGetDb.mockReturnValue(db);

    await syncCalendarDelta(account, calendar);

    expect(row.prepareDestroyPermanently).not.toHaveBeenCalled();
    expect(row.prepareUpdate).not.toHaveBeenCalled();
    expect(prepareCreate).not.toHaveBeenCalled();
    // Only the sync-token bookkeeping op is batched — no event write at all.
    expect(batch).toHaveBeenCalledTimes(1);
    expect((batch.mock.calls[0] as unknown[])[0]).toHaveLength(1);
  });

  it('updates a changed row in place instead of delete+recreate', async () => {
    mockSyncCollection.mockResolvedValue({ changed: ['h1'], deleted: [], newToken: 't2', reset: false });
    const ev = { ...evt('h1'), summary: 'renamed remotely' };
    mockFetchByHrefs.mockResolvedValue({ events: [ev], returnedHrefs: new Set(['h1']) });
    const row = fullRow(evt('h1'));
    const { db, prepareCreate } = makeDb({ calendarRow: tokenRow(), eventRows: [row] });
    mockGetDb.mockReturnValue(db);

    await syncCalendarDelta(account, calendar);

    expect(row.prepareUpdate).toHaveBeenCalledTimes(1);
    expect(row.prepareDestroyPermanently).not.toHaveBeenCalled();
    expect(prepareCreate).not.toHaveBeenCalled();
  });

  it('restructures occurrences: drops the vanished ones, creates the new, keeps the stable', async () => {
    mockSyncCollection.mockResolvedValue({ changed: ['h1'], deleted: [], newToken: 't2', reset: false });
    const master = evt('h1');
    const occ2 = { ...evt('h1'), uid: 'h1-uid_occ_2' };
    const occ3 = { ...evt('h1'), uid: 'h1-uid_occ_3' };
    // Server now expands to master + occ3; the DB still has master + occ2.
    mockFetchByHrefs.mockResolvedValue({ events: [master, occ3], returnedHrefs: new Set(['h1']) });
    const masterRow = fullRow(master);
    const occ2Row = fullRow(occ2);
    const { db, prepareCreate } = makeDb({ calendarRow: tokenRow(), eventRows: [masterRow, occ2Row] });
    mockGetDb.mockReturnValue(db);

    await syncCalendarDelta(account, calendar);

    expect(masterRow.prepareDestroyPermanently).not.toHaveBeenCalled();
    expect(masterRow.prepareUpdate).not.toHaveBeenCalled();
    expect(occ2Row.prepareDestroyPermanently).toHaveBeenCalled();
    expect(prepareCreate).toHaveBeenCalledTimes(1);
  });

  it('drops duplicate rows of the same event key, keeping the first', async () => {
    mockSyncCollection.mockResolvedValue({ changed: ['h1'], deleted: [], newToken: 't2', reset: false });
    const ev = evt('h1');
    mockFetchByHrefs.mockResolvedValue({ events: [ev], returnedHrefs: new Set(['h1']) });
    const first = fullRow(ev);
    const dupe = fullRow(ev);
    const { db, prepareCreate } = makeDb({ calendarRow: tokenRow(), eventRows: [first, dupe] });
    mockGetDb.mockReturnValue(db);

    await syncCalendarDelta(account, calendar);

    expect(first.prepareDestroyPermanently).not.toHaveBeenCalled();
    expect(dupe.prepareDestroyPermanently).toHaveBeenCalled();
    expect(prepareCreate).not.toHaveBeenCalled();
  });

  it('picks up an organizer-only change (previously invisible to the diff)', async () => {
    mockSyncCollection.mockResolvedValue({ changed: ['h1'], deleted: [], newToken: 't2', reset: false });
    const ev = { ...evt('h1'), organizerEmail: 'boss@example.com' };
    mockFetchByHrefs.mockResolvedValue({ events: [ev], returnedHrefs: new Set(['h1']) });
    const row = fullRow(evt('h1'));
    const { db } = makeDb({ calendarRow: tokenRow(), eventRows: [row] });
    mockGetDb.mockReturnValue(db);

    await syncCalendarDelta(account, calendar);

    expect(row.prepareUpdate).toHaveBeenCalledTimes(1);
  });
});

describe('syncEvents — pending local writes win over remote pulls', () => {
  const start = new Date('2026-07-01T00:00:00Z');
  const end = new Date('2026-08-01T00:00:00Z');

  function windowRow(uid: string) {
    return {
      uid,
      href: `h-${uid}`,
      accountId: account.id,
      calendarId: calendar.id,
      summary: 'old',
      prepareDestroyPermanently: jest.fn(() => ({ _op: 'del', uid })),
      prepareUpdate: jest.fn(() => ({ _op: 'upd', uid })),
    };
  }

  it('does not resurrect an event deleted while the fetch was running', async () => {
    mockFetchForCalendars.mockImplementation(async () => {
      markPending([keyOf('gone-uid')]);
      return outcome([{ ...evt('h1'), uid: 'gone-uid' }]);
    });
    const { db, batch } = makeDb({ eventRows: [] });
    mockGetDb.mockReturnValue(db);

    await syncEvents(account, [calendar], start, end);

    expect(batch).not.toHaveBeenCalled();
  });

  it('does not overwrite an edit made while the fetch was running', async () => {
    const row = windowRow('edited-uid');
    mockFetchForCalendars.mockImplementation(async () => {
      markPending([keyOf('edited-uid')]);
      return outcome([{ ...evt('h1'), uid: 'edited-uid', summary: 'stale' }]);
    });
    const { db, batch } = makeDb({ eventRows: [row] });
    mockGetDb.mockReturnValue(db);

    await syncEvents(account, [calendar], start, end);

    expect(batch).not.toHaveBeenCalled();
    expect(row.prepareUpdate).not.toHaveBeenCalled();
  });

  it('applies the rest of the batch around a pending key', async () => {
    const edited = windowRow('edited-uid');
    const dropped = windowRow('dropped-uid');
    mockFetchForCalendars.mockImplementation(async () => {
      markPending([keyOf('edited-uid')]);
      return outcome([{ ...evt('h1'), uid: 'edited-uid', summary: 'stale' }]);
    });
    const { db, batch } = makeDb({ eventRows: [edited, dropped] });
    mockGetDb.mockReturnValue(db);

    await syncEvents(account, [calendar], start, end);

    expect(edited.prepareUpdate).not.toHaveBeenCalled();
    expect(edited.prepareDestroyPermanently).not.toHaveBeenCalled();
    expect(dropped.prepareDestroyPermanently).toHaveBeenCalled();
    expect(batch).toHaveBeenCalled();
  });

  it('protects a local edit orphaned by a restart (marked, never released)', async () => {
    // Write landed locally, push never reached the server, app restarted:
    // the pending key persisted in MMKV.
    const row = windowRow('orphan-uid');
    markPending([keyOf('orphan-uid')]);
    mockFetchForCalendars.mockResolvedValue(
      outcome([{ ...evt('h1'), uid: 'orphan-uid', summary: 'stale' }]),
    );
    const { db, batch } = makeDb({ eventRows: [row] });
    mockGetDb.mockReturnValue(db);

    await syncEvents(account, [calendar], start, end);

    expect(row.prepareUpdate).not.toHaveBeenCalled();
    expect(row.prepareDestroyPermanently).not.toHaveBeenCalled();
    expect(batch).not.toHaveBeenCalled();
  });

  it('does not resurrect an event deleted locally but never pushed (restart)', async () => {
    markPending([keyOf('gone-uid')]);
    mockFetchForCalendars.mockResolvedValue(outcome([{ ...evt('h1'), uid: 'gone-uid' }]));
    const { db, batch, prepareCreate } = makeDb({ eventRows: [] });
    mockGetDb.mockReturnValue(db);

    await syncEvents(account, [calendar], start, end);

    expect(prepareCreate).not.toHaveBeenCalled();
    expect(batch).not.toHaveBeenCalled();
  });

  it('still removes a row the server dropped when nothing was written locally', async () => {
    const stale = windowRow('stale-uid');
    mockFetchForCalendars.mockResolvedValue(outcome([]));
    const { db, batch } = makeDb({ eventRows: [stale] });
    mockGetDb.mockReturnValue(db);

    await syncEvents(account, [calendar], start, end);

    expect(stale.prepareDestroyPermanently).toHaveBeenCalled();
    expect(batch).toHaveBeenCalled();
  });

  it('applies remote changes to a key whose local write already resolved', async () => {
    markPending([keyOf('old-edit-uid')]);
    releasePending([keyOf('old-edit-uid')]);
    const row = windowRow('old-edit-uid');
    mockFetchForCalendars.mockResolvedValue(outcome([{ ...evt('h1'), uid: 'old-edit-uid' }]));
    const { db, batch } = makeDb({ eventRows: [row] });
    mockGetDb.mockReturnValue(db);

    await syncEvents(account, [calendar], start, end);

    expect(batch).toHaveBeenCalled();
  });
});

describe('syncEvents — one failing calendar must not wipe the others', () => {
  const start = new Date('2026-07-01T00:00:00Z');
  const end = new Date('2026-08-01T00:00:00Z');

  const other: CalendarMeta = {
    ...calendar,
    id: 'https://cloud.example.com/remote.php/dav/calendars/john/shared/',
    url: 'https://cloud.example.com/remote.php/dav/calendars/john/shared/',
    displayName: 'Shared',
    slug: 'shared',
  };

  function rowIn(cal: CalendarMeta, uid: string) {
    return {
      uid,
      href: `h-${uid}`,
      accountId: account.id,
      calendarId: cal.id,
      summary: 'old',
      prepareDestroyPermanently: jest.fn(() => ({ _op: 'del', uid })),
      prepareUpdate: jest.fn(() => ({ _op: 'upd', uid })),
    };
  }

  it('writes the events of the calendars that answered', async () => {
    mockFetchForCalendars.mockResolvedValue({
      events: [{ ...evt('h1'), uid: 'fresh-uid' }],
      syncedCalendarIds: [calendar.id],
      failures: [new Error('fetchEvents HTTP 403')],
    });
    const { db, batch, prepareCreate } = makeDb({ eventRows: [] });
    mockGetDb.mockReturnValue(db);

    await syncEvents(account, [calendar, other], start, end);

    expect(prepareCreate).toHaveBeenCalledTimes(1);
    expect(batch).toHaveBeenCalled();
  });

  it('keeps the stored rows of a calendar whose fetch failed', async () => {
    const kept = rowIn(other, 'other-uid');
    mockFetchForCalendars.mockResolvedValue({
      events: [],
      syncedCalendarIds: [calendar.id],
      failures: [new Error('fetchEvents HTTP 403')],
    });
    const { db } = makeDb({ eventRows: [kept] });
    mockGetDb.mockReturnValue(db);

    await syncEvents(account, [calendar, other], start, end);

    expect(kept.prepareDestroyPermanently).not.toHaveBeenCalled();
  });

  it('still removes a stale row of a calendar that answered', async () => {
    const stale = rowIn(calendar, 'stale-uid');
    const kept = rowIn(other, 'other-uid');
    mockFetchForCalendars.mockResolvedValue({
      events: [],
      syncedCalendarIds: [calendar.id],
      failures: [new Error('fetchEvents HTTP 403')],
    });
    const { db } = makeDb({ eventRows: [stale, kept] });
    mockGetDb.mockReturnValue(db);

    await syncEvents(account, [calendar, other], start, end);

    expect(stale.prepareDestroyPermanently).toHaveBeenCalled();
    expect(kept.prepareDestroyPermanently).not.toHaveBeenCalled();
  });

  it('removes rows orphaned by a calendar that no longer exists', async () => {
    const orphan = rowIn(other, 'orphan-uid');
    mockFetchForCalendars.mockResolvedValue({
      events: [],
      syncedCalendarIds: [calendar.id],
      failures: [],
    });
    const { db } = makeDb({ eventRows: [orphan] });
    mockGetDb.mockReturnValue(db);

    await syncEvents(account, [calendar], start, end);

    expect(orphan.prepareDestroyPermanently).toHaveBeenCalled();
  });

  it('throws and touches nothing when every calendar fetch failed', async () => {
    const kept = rowIn(calendar, 'keep-uid');
    mockFetchForCalendars.mockResolvedValue({
      events: [],
      syncedCalendarIds: [],
      failures: [new Error('Network request failed'), new Error('Network request failed')],
    });
    const { db, batch } = makeDb({ eventRows: [kept] });
    mockGetDb.mockReturnValue(db);

    await expect(syncEvents(account, [calendar, other], start, end)).rejects.toThrow(
      '2/2 calendar fetch(es) failed',
    );
    expect(kept.prepareDestroyPermanently).not.toHaveBeenCalled();
    expect(batch).not.toHaveBeenCalled();
  });

  it('does nothing when there are no calendars to sync', async () => {
    const kept = rowIn(calendar, 'keep-uid');
    const { db, batch } = makeDb({ eventRows: [kept] });
    mockGetDb.mockReturnValue(db);

    await syncEvents(account, [], start, end);

    expect(mockFetchForCalendars).not.toHaveBeenCalled();
    expect(kept.prepareDestroyPermanently).not.toHaveBeenCalled();
    expect(batch).not.toHaveBeenCalled();
  });
});

describe('syncEvents — an all-day event on the window edge must not be re-created', () => {
  const edge = new Date(2026, 6, 1);
  const start = edge;
  const end = new Date(2026, 8, 30, 23, 59, 59, 999);

  const allDayEvent = {
    uid: 'boundary-uid',
    href: 'h-boundary',
    calendarId: calendar.id,
    accountId: account.id,
    summary: 'Braune Tonne',
    allDay: true,
    color: '#fff',
    dtstart: edge,
    dtend: edge,
    isRecurring: false,
  } as CalendarEvent;

  function storedRow() {
    return {
      id: 'row-1',
      uid: 'boundary-uid',
      href: 'h-boundary',
      accountId: account.id,
      calendarId: calendar.id,
      summary: 'Braune Tonne',
      start: edge.getTime(),
      end: edge.getTime(),
      allDay: true,
      color: '#fff',
      attendees: '[]',
      isTask: false,
      prepareDestroyPermanently: jest.fn(() => ({ _op: 'del' })),
      prepareUpdate: jest.fn(() => ({ _op: 'upd' })),
    };
  }

  function makeEdgeDb(windowRows: any[], strayRows: any[]) {
    const results = [windowRows, strayRows];
    const batch = jest.fn(async () => {});
    const prepareCreate = jest.fn(() => ({ _op: 'create' }));
    const eventsCol = {
      query: jest.fn(() => ({ fetch: jest.fn(async () => results.shift() ?? []) })),
      prepareCreate,
    };
    const db = {
      get: jest.fn(() => eventsCol),
      write: jest.fn(async (fn: () => Promise<unknown>) => fn()),
      batch,
    };
    return { db, batch, prepareCreate };
  }

  it('finds the row by uid instead of creating a duplicate', async () => {
    const row = storedRow();
    mockFetchForCalendars.mockResolvedValue(outcome([allDayEvent]));
    const { db, batch, prepareCreate } = makeEdgeDb([], [row]);
    mockGetDb.mockReturnValue(db);

    await syncEvents(account, [calendar], start, end);

    expect(prepareCreate).not.toHaveBeenCalled();
    expect(row.prepareDestroyPermanently).not.toHaveBeenCalled();
    expect(batch).not.toHaveBeenCalled();
  });

  it('drops the extra copies an earlier sync already stacked up', async () => {
    const kept = storedRow();
    const dupe = { ...storedRow(), id: 'row-2' };
    mockFetchForCalendars.mockResolvedValue(outcome([allDayEvent]));
    const { db, prepareCreate } = makeEdgeDb([], [kept, dupe]);
    mockGetDb.mockReturnValue(db);

    await syncEvents(account, [calendar], start, end);

    expect(prepareCreate).not.toHaveBeenCalled();
    expect(kept.prepareDestroyPermanently).not.toHaveBeenCalled();
    expect(dupe.prepareDestroyPermanently).toHaveBeenCalled();
  });

  it('never deletes a uid-matched row that lies outside the synced window', async () => {
    const outside = { ...storedRow(), uid: 'other-uid', id: 'row-3' };
    mockFetchForCalendars.mockResolvedValue(outcome([allDayEvent]));
    const { db } = makeEdgeDb([], [outside]);
    mockGetDb.mockReturnValue(db);

    await syncEvents(account, [calendar], start, end);

    expect(outside.prepareDestroyPermanently).not.toHaveBeenCalled();
  });
});
