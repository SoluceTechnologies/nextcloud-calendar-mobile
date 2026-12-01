import { replayPendingDeletions, schedulePendingDeletionReplay } from '@/features/event/utils/pendingDeletionReplay';
import { deleteEvent, fetchEventIcs, updateEvent } from '@/services/nextcloud/caldav';
import { listPendingDeletions, deletePendingDeletion } from '@/database/pendingDeletions';
import { markPendingDeletionSuperseded, matchesPendingDeletion, pendingKeys, releasePending, releasePendingDeletion } from '@/database/pendingWrites';
import type { Account } from '@/types';

jest.mock('@/services/nextcloud/caldav', () => ({
  deleteEvent: jest.fn(async () => undefined),
  fetchEventIcs: jest.fn(),
  updateEvent: jest.fn(async () => undefined),
}));

jest.mock('@/database/pendingDeletions', () => ({
  listPendingDeletions: jest.fn(),
  deletePendingDeletion: jest.fn(async () => undefined),
}));

const account: Account = {
  id: 'acc-1',
  displayName: 'Work',
  baseUrl: 'https://cloud.example.com',
  username: 'john',
  appPassword: 'xxxx',
  davUserId: 'john',
};

const key = 'acc-1|cal-1|evt-1';
const row = {
  id: 'deletion-1',
  accountId: 'acc-1',
  calendarId: 'cal-1',
  href: '/remote.php/dav/calendars/john/perso/evt-1.ics',
  baseUid: 'evt-1',
  scope: 'all' as const,
  occurrenceStart: undefined,
  eventKeys: [key],
  isRecurring: false,
  createdAt: 1,
};

const mockedList = listPendingDeletions as jest.MockedFunction<typeof listPendingDeletions>;
const mockedDeleteRow = deletePendingDeletion as jest.MockedFunction<typeof deletePendingDeletion>;
const mockedDeleteEvent = deleteEvent as jest.MockedFunction<typeof deleteEvent>;
const mockedFetchIcs = fetchEventIcs as jest.MockedFunction<typeof fetchEventIcs>;
const mockedUpdateEvent = updateEvent as jest.MockedFunction<typeof updateEvent>;

function cleanupPending(): void {
  while (pendingKeys().size > 0) releasePending([...pendingKeys()]);
  releasePendingDeletion('deletion-1');
  releasePendingDeletion('deletion-first');
  releasePendingDeletion('deletion-second');
  releasePendingDeletion('allday-serie');
}

beforeEach(() => {
  jest.clearAllMocks();
  cleanupPending();
  mockedList.mockResolvedValue([]);
  mockedDeleteEvent.mockResolvedValue(undefined);
  mockedUpdateEvent.mockResolvedValue(undefined);
});

afterEach(cleanupPending);

describe('replayPendingDeletions', () => {
  it('replays a non-recurring delete, clears its journal row and releases the guards', async () => {
    mockedList.mockResolvedValue([row]);

    const result = await replayPendingDeletions([account]);

    expect(result).toEqual({ replayed: 1, remaining: 0, skipped: 0 });
    expect(mockedDeleteEvent).toHaveBeenCalledWith(account, row.href);
    expect(mockedDeleteRow).toHaveBeenCalledWith(row.id);
    expect(pendingKeys().has(key)).toBe(false);
    expect(matchesPendingDeletion({
      key,
      accountId: row.accountId,
      calendarId: row.calendarId,
      uid: row.baseUid,
      href: row.href,
      occurrenceStart: 1,
    })).toBe(false);
  });

  it('keeps the journal and guards when the server commit fails, then a later retry succeeds', async () => {
    mockedList.mockResolvedValue([row]);
    mockedDeleteEvent.mockRejectedValueOnce(new Error('network down'));

    const failed = await replayPendingDeletions([account]);

    expect(failed).toEqual({ replayed: 0, remaining: 1, skipped: 0 });
    expect(mockedDeleteRow).not.toHaveBeenCalled();
    expect(pendingKeys().has(key)).toBe(true);
    expect(matchesPendingDeletion({
      key,
      accountId: row.accountId,
      calendarId: row.calendarId,
      uid: row.baseUid,
      href: row.href,
      occurrenceStart: 1,
    })).toBe(true);

    const retried = await replayPendingDeletions([account]);
    expect(retried).toEqual({ replayed: 1, remaining: 0, skipped: 0 });
    expect(mockedDeleteRow).toHaveBeenCalledWith(row.id);
    expect(pendingKeys().has(key)).toBe(false);
  });

  it('replays a scoped recurring deletion as a fresh read-modify-write with EXDATE', async () => {
    const occurrenceStart = Date.parse('2026-03-10T13:00:00Z');
    mockedList.mockResolvedValue([{
      ...row,
      baseUid: 'serie-1',
      href: '/remote.php/dav/calendars/john/perso/serie-1.ics',
      scope: 'this',
      occurrenceStart,
      eventKeys: ['acc-1|cal-1|serie-1_occ_20260310'],
      isRecurring: true,
    }]);
    mockedFetchIcs.mockResolvedValue('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:serie-1\r\nDTSTART;TZID=UTC:20260310T130000\r\nRRULE:FREQ=DAILY\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n');

    const result = await replayPendingDeletions([account]);

    expect(result.replayed).toBe(1);
    expect(mockedFetchIcs).toHaveBeenCalledWith(account, '/remote.php/dav/calendars/john/perso/serie-1.ics');
    expect(mockedUpdateEvent).toHaveBeenCalledTimes(1);
    expect(mockedUpdateEvent.mock.calls[0][2]).toContain('EXDATE');
    expect(mockedDeleteEvent).not.toHaveBeenCalled();
  });

  it('treats a missing recurring master as already committed instead of failing forever', async () => {
    mockedList.mockResolvedValue([{
      ...row,
      scope: 'this',
      occurrenceStart: Date.parse('2026-03-10T13:00:00Z'),
      isRecurring: true,
    }]);
    mockedFetchIcs.mockRejectedValue(new Error('fetchEventIcs HTTP 404'));

    const result = await replayPendingDeletions([account]);

    expect(result).toEqual({ replayed: 1, remaining: 0, skipped: 0 });
    expect(mockedUpdateEvent).not.toHaveBeenCalled();
    expect(mockedDeleteRow).toHaveBeenCalledWith(row.id);
  });




  it('does not commit or clean again a row superseded by a newer import while queued', async () => {
    mockedList.mockResolvedValue([row]);
    markPendingDeletionSuperseded(row.id);

    const result = await replayPendingDeletions([account]);

    expect(result).toEqual({ replayed: 0, remaining: 0, skipped: 1 });
    expect(mockedDeleteEvent).not.toHaveBeenCalled();
    expect(mockedDeleteRow).not.toHaveBeenCalled();
  });

  it('uses the persisted all-day cutoff date instead of the stored instant', async () => {
    mockedList.mockResolvedValue([{
      ...row,
      baseUid: 'allday-serie',
      href: '/remote.php/dav/calendars/john/perso/allday-serie.ics',
      scope: 'thisAndFollowing',
      occurrenceStart: Date.UTC(2026, 0, 9),
      cutoffDate: '2026-01-10',
      eventKeys: ['acc-1|cal-1|allday-serie_occ_1'],
      isRecurring: true,
    }]);
    mockedFetchIcs.mockResolvedValue('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:allday-serie\r\nDTSTART;VALUE=DATE:20260101\r\nRRULE:FREQ=DAILY\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n');

    const result = await replayPendingDeletions([account]);

    expect(result.replayed).toBe(1);
    expect(mockedUpdateEvent).toHaveBeenCalledTimes(1);
    // Le cutoff attendu est la veille de la date choisie, minuit heure locale —
    // calculé dynamiquement pour rester indépendant du fuseau du test.
    const expected = new Date('2026-01-10T00:00:00');
    expected.setDate(expected.getDate() - 1);
    const stamp = expected.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    expect(mockedUpdateEvent.mock.calls[0][2]).toContain(`UNTIL=${stamp}`);
  });

  it('ignores an all-day exception cutoff when the fetched series master is timed', async () => {
    mockedList.mockResolvedValue([{
      ...row,
      baseUid: 'timed-serie',
      href: '/remote.php/dav/calendars/john/perso/timed-serie.ics',
      scope: 'thisAndFollowing',
      occurrenceStart: Date.UTC(2026, 0, 10, 9),
      cutoffDate: '2026-01-10',
      eventKeys: ['acc-1|cal-1|timed-serie_occ_1'],
      isRecurring: true,
    }]);
    mockedFetchIcs.mockResolvedValue('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:timed-serie\r\nDTSTART:20260101T090000Z\r\nRRULE:FREQ=DAILY\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:timed-serie\r\nRECURRENCE-ID:20260110T090000Z\r\nDTSTART;VALUE=DATE:20260110\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n');

    const result = await replayPendingDeletions([account]);

    expect(result.replayed).toBe(1);
    expect(mockedUpdateEvent.mock.calls[0][2]).toMatch(/UNTIL=20260109T\d{6}Z/);
    expect(mockedUpdateEvent.mock.calls[0][2]).not.toContain('UNTIL=20260109T000000Z');
  });


  it('treats a 404 DELETE as already committed and clears the journal', async () => {
    mockedList.mockResolvedValue([row]);
    mockedDeleteEvent.mockRejectedValueOnce(new Error('deleteEvent HTTP 404'));

    const result = await replayPendingDeletions([account]);

    expect(result).toEqual({ replayed: 1, remaining: 0, skipped: 0 });
    expect(mockedDeleteRow).toHaveBeenCalledWith(row.id);
    expect(pendingKeys().has(key)).toBe(false);
  });

  it('schedules retries with backoff until a live deletion commit succeeds', async () => {
    jest.useFakeTimers();
    try {
      mockedList.mockResolvedValue([row]);
      mockedDeleteEvent
        .mockRejectedValueOnce(new Error('server 500'))
        .mockRejectedValueOnce(new Error('server 500'))
        .mockResolvedValue(undefined);

      schedulePendingDeletionReplay(() => [account]);
      expect(mockedDeleteEvent).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(15000);
      expect(mockedDeleteEvent).toHaveBeenCalledTimes(1);
      expect(mockedDeleteRow).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(29999);
      expect(mockedDeleteEvent).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(mockedDeleteEvent).toHaveBeenCalledTimes(2);
      expect(mockedDeleteRow).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(60000);
      expect(mockedDeleteEvent).toHaveBeenCalledTimes(3);
      expect(mockedDeleteRow).toHaveBeenCalledWith(row.id);
    } finally {
      jest.clearAllTimers();
      jest.useRealTimers();
    }
  });
});
