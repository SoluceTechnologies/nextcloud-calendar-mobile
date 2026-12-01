import {
  markPending,
  markPendingDeletion,
  matchesPendingDeletion,
  pendingKeys,
  releasePending,
  releasePendingDeletion,
} from '../../src/database/pendingWrites';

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


  describe('deletion guards', () => {
    const intent = {
      accountId: 'acc-1',
      calendarId: 'cal-1',
      href: '/series.ics',
      baseUid: 'series',
      scope: 'all' as const,
      eventKeys: [key('series')],
    };
    const event = (uid: string, occurrenceStart = 1000) => ({
      key: key(uid),
      accountId: 'acc-1',
      calendarId: 'cal-1',
      uid,
      href: '/series.ics',
      occurrenceStart,
    });

    afterEach(() => {
      releasePendingDeletion('deletion-1');
    });

    it('matches every expanded occurrence of a series-wide deletion without prefix collisions', () => {
      markPendingDeletion('deletion-1', intent);

      expect(matchesPendingDeletion(event('series'))).toBe(true);
      expect(matchesPendingDeletion(event('series_occ_20260310'))).toBe(true);
      expect(matchesPendingDeletion(event('series2_occ_20260310'))).toBe(false);

      markPendingDeletion('deletion-1', { ...intent, baseUid: 'team' });
      expect(matchesPendingDeletion(event('team-review_occ_20260310'))).toBe(false);
    });

    it('scope this only hides the exact removed occurrence keys', () => {
      markPendingDeletion('deletion-1', {
        ...intent,
        scope: 'this',
        occurrenceStart: 1000,
        eventKeys: [key('series_occ_20260310')],
      });

      expect(matchesPendingDeletion(event('series_occ_20260310', 1000))).toBe(true);
      expect(matchesPendingDeletion(event('series_occ_20260311', 2000))).toBe(false);
    });

    it('scope thisAndFollowing hides occurrences from the cutoff onward only', () => {
      markPendingDeletion('deletion-1', {
        ...intent,
        scope: 'thisAndFollowing',
        occurrenceStart: 2000,
      });

      expect(matchesPendingDeletion(event('series_occ_before', 1000))).toBe(false);
      expect(matchesPendingDeletion(event('series_occ_cutoff', 2000))).toBe(true);
      expect(matchesPendingDeletion(event('series_occ_after', 3000))).toBe(true);
    });

    it('does not match another account, calendar or href, and release removes the guard', () => {
      markPendingDeletion('deletion-1', intent);

      expect(matchesPendingDeletion({ ...event('series'), accountId: 'acc-2' })).toBe(false);
      expect(matchesPendingDeletion({ ...event('series'), calendarId: 'cal-2' })).toBe(false);
      expect(matchesPendingDeletion({ ...event('series'), href: '/other.ics' })).toBe(false);

      releasePendingDeletion('deletion-1');
      expect(matchesPendingDeletion(event('series_occ_20260310'))).toBe(false);
    });
  });
});
