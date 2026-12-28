import { markPending, pendingKeys, releasePending } from '../../src/database/pendingWrites';
import { storage } from '@/storage';

const key = (uid: string) => `acc-1|cal-1|${uid}`;

describe('pendingWrites', () => {
  afterEach(() => {
    while (pendingKeys().size > 0) releasePending([...pendingKeys()]);
  });

  it('returns an empty set when nothing was written', () => {
    expect(pendingKeys().size).toBe(0);
  });

  it('marks keys as pending and releases them', () => {
    markPending([key('a'), key('b')]);
    expect(pendingKeys()).toEqual(new Set([key('a'), key('b')]));

    releasePending([key('a'), key('b')]);
    expect(pendingKeys().size).toBe(0);
  });

  it('keeps a key pending until its refcount reaches zero', () => {
    markPending([key('a')]);
    markPending([key('a')]);

    releasePending([key('a')]);
    expect(pendingKeys().has(key('a'))).toBe(true);

    releasePending([key('a')]);
    expect(pendingKeys().has(key('a'))).toBe(false);
  });

  it('starts empty in a new process, so an orphaned write never blocks sync forever', () => {
    markPending([key('orphan')]);
    jest.isolateModules(() => {
      const fresh = require('../../src/database/pendingWrites') as typeof import('../../src/database/pendingWrites');
      expect(fresh.pendingKeys().size).toBe(0);
    });
  });

  it('ignores releases for keys that are not pending', () => {
    releasePending([key('unknown')]);
    expect(pendingKeys().size).toBe(0);
  });

  it('releases only the keys it is given', () => {
    markPending([key('a'), key('b'), key('c')]);
    releasePending([key('b')]);
    expect(pendingKeys()).toEqual(new Set([key('a'), key('c')]));
  });
});

type PendingWrites = typeof import('@/database/pendingWrites');

function startApp(): PendingWrites {
  let pendingWrites!: PendingWrites;
  jest.isolateModules(() => {
    jest.doMock('@/storage', () => ({ storage }));
    pendingWrites = require('@/database/pendingWrites');
  });
  return pendingWrites;
}

describe('unfinished writes', () => {
  beforeEach(() => storage.clearAll());

  it('asks for the calendar to be read again when the app stopped during a write', () => {
    startApp().markPending(['account|personal|lunch']);

    const restarted = startApp();
    expect(restarted.pendingKeys().size).toBe(0);
    const request = restarted.fullRereadRequest('account', 'personal');
    expect(request).toBeDefined();
    expect(restarted.fullRereadRequest('account', 'shared')).toBeUndefined();

    restarted.confirmFullReread('account', 'personal', request);
    expect(startApp().fullRereadRequest('account', 'personal')).toBeUndefined();
  });

  it('asks for nothing after a finished write', () => {
    const app = startApp();
    app.markPending(['account|personal|lunch', 'account|personal|dinner']);
    app.releasePending(['account|personal|lunch', 'account|personal|dinner']);
    expect(startApp().fullRereadRequest('account', 'personal')).toBeUndefined();
  });

  it('keeps a request made while the calendar was being read', () => {
    const app = startApp();
    app.requestFullReread('account', 'personal');
    const request = app.fullRereadRequest('account', 'personal');
    app.requestFullReread('account', 'personal');
    app.confirmFullReread('account', 'personal', request);
    expect(app.fullRereadRequest('account', 'personal')).toBeDefined();
  });
});
