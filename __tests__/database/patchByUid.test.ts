import { patchByUid } from '@/database/eventWrites';
import { pendingKeys, releasePending } from '@/database/pendingWrites';
import { getDatabaseInstance } from '@/database/DatabaseProvider';
import type { Attendee } from '@/types';

jest.mock('@/database/DatabaseProvider');
jest.mock('@/database/utils/safeTransaction', () => ({
  safeWrite: (_db: unknown, fn: () => Promise<unknown>) => fn(),
}));

const mockGetDb = getDatabaseInstance as jest.Mock;

function fakeRow(accountId: string, calendarId: string, uid: string) {
  const row: Record<string, unknown> & {
    accountId: string;
    calendarId: string;
    uid: string;
    prepareUpdate: (fn: (r: never) => void) => () => void;
  } = {
    accountId,
    calendarId,
    uid,
    attendees: '[]',
    prepareUpdate: (fn) => () => fn(row as never),
  };
  return row;
}

function fakeDb(rows: ReturnType<typeof fakeRow>[]) {
  return {
    get: () => ({
      query: () => ({ fetch: async () => rows }),
    }),
    batch: async (ops: (() => void)[]) => ops.forEach((op) => op()),
  };
}

const attendees: Attendee[] = [{ email: 'bob@example.com', partstat: 'accepted' }];

describe('patchByUid pending tracking', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });
  afterEach(() => {
    while (pendingKeys().size > 0) releasePending([...pendingKeys()]);
  });

  it('marks rows pending by default, protecting optimistic un-pushed writes', async () => {
    mockGetDb.mockReturnValue(fakeDb([fakeRow('acc-1', 'cal-1', 'uid-1')]));

    await patchByUid('acc-1', 'uid-1', { attendees });

    expect(pendingKeys().has('acc-1|cal-1|uid-1')).toBe(true);
  });

  it('leaves sync unblocked with trackPending: false — the post-confirmation RSVP path', async () => {
    const row = fakeRow('acc-1', 'cal-1', 'uid-1');
    mockGetDb.mockReturnValue(fakeDb([row]));

    // Regression: useUpdateAttendeeStatus patches the local cache only AFTER the server
    // write succeeded. Marking the rows pending there was never released, so sync skipped
    // the event's later updates and deletions forever while advancing its sync token.
    await patchByUid('acc-1', 'uid-1', { attendees }, { trackPending: false });

    expect(pendingKeys().size).toBe(0);
    // The patch itself is still applied.
    expect(JSON.parse(row.attendees as string)).toEqual([
      expect.objectContaining({ email: 'bob@example.com', partstat: 'accepted' }),
    ]);
  });
});
