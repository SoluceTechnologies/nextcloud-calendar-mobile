import { insertEvents, removeWhere, removeWhereWithDeletionJournal } from '@/database/eventWrites';
import { matchesPendingDeletion, pendingKeys, releasePending, releasePendingDeletion } from '@/database/pendingWrites';
import { getDatabaseInstance } from '@/database/DatabaseProvider';

jest.mock('@/database/DatabaseProvider', () => ({
  getDatabaseInstance: jest.fn(),
}));

// Vrai module pendingWrites (en mémoire) : le test vérifie le refcount réel.
jest.mock('@/database/mappers/event', () => ({
  mapEventToShared: (r: unknown) => r,
}));

const row = {
  id: 'wm-1',
  accountId: 'acc-1',
  calendarId: 'cal-1',
  uid: 'evt-1',
  href: '/evt-1.ics',
  summary: 'Event',
  start: 1,
  end: 2,
  prepareMarkAsDeleted: jest.fn(() => ({ op: 'delete' })),
};

function makeDb(batchImpl: (ops: unknown[]) => Promise<void>, fetchedRows: unknown[] = [row]) {
  const eventCollection = {
    query: jest.fn(() => ({ fetch: jest.fn(async () => fetchedRows) })),
    prepareCreate: jest.fn((build: (record: Record<string, unknown>) => void) => {
      const record: Record<string, unknown> = { op: 'create-event' };
      build(record);
      return record;
    }),
  };
  const deletionCollection = {
    query: jest.fn(() => ({ fetch: jest.fn(async () => []) })),
    find: jest.fn(async () => { throw new Error('not found'); }),
    prepareCreate: jest.fn((build: (record: Record<string, unknown>) => void) => {
      const record: Record<string, unknown> = { id: 'journal-1' };
      build(record);
      return record;
    }),
  };
  return {
    get: jest.fn((table: string) => table === 'pending_deletions' ? deletionCollection : eventCollection),
    batch: jest.fn(batchImpl),
    write: jest.fn(async (fn: () => Promise<void>) => fn()),
    deletionCollection,
  };
}

const deletionDraft = {
  accountId: 'acc-1',
  calendarId: 'cal-1',
  href: '/evt-1.ics',
  baseUid: 'evt-1',
  scope: 'all' as const,
  isRecurring: false,
};

beforeEach(() => {
  jest.clearAllMocks();
  // pendingWrites est un module en mémoire partagé — repartir propre.
  for (const key of pendingKeys()) {
    // pas d'API de reset : release unitaire via import dynamique inutile ici,
    // les tests ci-dessous repartent de zéro par conception du refcount.
    void key;
  }
});

describe('removeWhere', () => {
  it('batch failure releases pending marks — surviving events stay syncable', async () => {
    const db = makeDb(async () => { throw new Error('sqlite locked'); });
    (getDatabaseInstance as jest.Mock).mockReturnValue(db);

    await expect(
      removeWhere('acc-1', () => true),
    ).rejects.toThrow('sqlite locked');

    // Les clés marquées avant le batch rejeté doivent être relâchées —
    // sinon la synchro ignorerait l'événement survivant indéfiniment.
    expect(pendingKeys().size).toBe(0);
  });

  it('successful batch keeps pending marks for the deletion window', async () => {
    const db = makeDb(async () => undefined);
    (getDatabaseInstance as jest.Mock).mockReturnValue(db);

    const before = pendingKeys().size;
    await removeWhere('acc-1', () => true);
    expect(pendingKeys().size).toBe(before + 1);
    // Nettoyage pour ne pas fuiter vers d'autres tests.
    const { releasePending } = jest.requireActual('@/database/pendingWrites') as typeof import('@/database/pendingWrites');
    releasePending(['acc-1|cal-1|evt-1']);
  });
});

describe('deletion journal atomicity', () => {
  afterEach(() => {
    releasePending(['acc-1|cal-1|evt-1']);
    releasePendingDeletion('journal-1');
  });

  it('writes the deletion tombstones and the journal row in one batch', async () => {
    const db = makeDb(async () => undefined);
    (getDatabaseInstance as jest.Mock).mockReturnValue(db);

    const result = await removeWhereWithDeletionJournal('acc-1', () => true, deletionDraft);

    expect(result.removed).toHaveLength(1);
    expect(result.journalId).toBe('journal-1');
    const ops = db.batch.mock.calls[0][0] as Record<string, unknown>[];
    expect(ops).toHaveLength(2);
    expect(ops[0]).toEqual({ op: 'delete' });
    expect(ops[1]).toMatchObject({
      id: 'journal-1',
      accountId: 'acc-1',
      calendarId: 'cal-1',
      href: '/evt-1.ics',
      baseUid: 'evt-1',
      scope: 'all',
      eventKeys: '["acc-1|cal-1|evt-1"]',
    });
    expect(matchesPendingDeletion({
      key: 'acc-1|cal-1|evt-1',
      accountId: 'acc-1',
      calendarId: 'cal-1',
      uid: 'evt-1',
      href: '/evt-1.ics',
      occurrenceStart: 1,
    })).toBe(true);
  });

  it('does not register the deletion guard when the atomic batch fails', async () => {
    const db = makeDb(async () => { throw new Error('sqlite locked'); });
    (getDatabaseInstance as jest.Mock).mockReturnValue(db);

    await expect(
      removeWhereWithDeletionJournal('acc-1', () => true, deletionDraft),
    ).rejects.toThrow('sqlite locked');

    expect(pendingKeys().size).toBe(0);
    expect(matchesPendingDeletion({
      key: 'acc-1|cal-1|evt-1',
      accountId: 'acc-1',
      calendarId: 'cal-1',
      uid: 'evt-1',
      href: '/evt-1.ics',
      occurrenceStart: 1,
    })).toBe(false);
  });

});
