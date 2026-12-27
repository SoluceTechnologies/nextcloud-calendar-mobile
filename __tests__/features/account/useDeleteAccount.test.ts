import { renderHook, act } from '@testing-library/react-native';

import { useDeleteAccount } from '@/features/account/hooks/useMutateAccount';
import { ClearDatabaseForAccount } from '@/database/DatabaseProvider';
import { deleteAccount } from '@/services/nextcloud/auth';
import { getAccounts, refreshAccounts } from '@/hooks/useAccounts';
import { revokeAppPassword } from '@/services/nextcloud/nextcloud';
import type { Account } from '@/types';
import { setCachedContacts, getCachedContacts } from '@/services/nextcloud/contactCache';
import { readSubscriptionFeedCache, writeSubscriptionFeedCache } from '@/services/nextcloud/subscriptionFeedCache';
import { storage } from '@/storage';
import { writeAgendaTimeline, readAgendaSnapshot } from '@/features/widget/storage/widgetStore';
import { scheduleEventAlerts } from '@/features/notifications/scheduleAlerts';
import { useAccountStore } from '@/stores/accountStore';

jest.mock('@/database/DatabaseProvider', () => ({ ClearDatabaseForAccount: jest.fn() }));
jest.mock('@/services/nextcloud/auth', () => ({ deleteAccount: jest.fn(), saveAccount: jest.fn() }));
jest.mock('@/services/nextcloud/caldav', () => ({ validateCredentials: jest.fn() }));
jest.mock('@/hooks/useAccounts', () => ({ refreshAccounts: jest.fn(async () => []), getAccounts: jest.fn(() => []) }));
jest.mock('@/services/nextcloud/nextcloud', () => ({ revokeAppPassword: jest.fn(async () => undefined) }));
jest.mock('@/features/notifications/scheduleAlerts', () => ({ scheduleEventAlerts: jest.fn(async () => undefined) }));

const clearDb = ClearDatabaseForAccount as jest.MockedFunction<typeof ClearDatabaseForAccount>;
const dropCredentials = deleteAccount as jest.MockedFunction<typeof deleteAccount>;
const revokePassword = revokeAppPassword as jest.MockedFunction<typeof revokeAppPassword>;

const appCreatedAccount: Account = {
  id: 'acc1',
  displayName: 'Alice',
  baseUrl: 'https://cloud.example.com',
  username: 'alice',
  appPassword: 'app-pw',
  davUserId: 'alice',
  ownsAppPassword: true,
};

describe('useDeleteAccount', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    storage.clearAll();
    (refreshAccounts as jest.Mock).mockResolvedValue([]);
    (getAccounts as jest.Mock).mockReturnValue([]);
  });

  it('revokes an app password the app created, after the purge and before dropping the credentials', async () => {
    const order: string[] = [];
    (getAccounts as jest.Mock).mockReturnValue([appCreatedAccount]);
    clearDb.mockImplementation(async () => { order.push('db'); });
    revokePassword.mockImplementation(async () => { order.push('revoke'); });
    dropCredentials.mockImplementation(async () => { order.push('credentials'); });

    const { result } = renderHook(() => useDeleteAccount());
    await act(async () => { await result.current.mutateAsync('acc1'); });

    expect(order).toEqual(['db', 'revoke', 'credentials']);
    expect(revokePassword).toHaveBeenCalledWith(appCreatedAccount);
  });

  it('leaves an app password typed by hand alone, since other clients may share it', async () => {
    (getAccounts as jest.Mock).mockReturnValue([{ ...appCreatedAccount, ownsAppPassword: undefined }]);

    const { result } = renderHook(() => useDeleteAccount());
    await act(async () => { await result.current.mutateAsync('acc1'); });

    expect(revokePassword).not.toHaveBeenCalled();
    expect(dropCredentials).toHaveBeenCalledWith('acc1');
  });

  it('still removes the account when the revocation fails', async () => {
    (getAccounts as jest.Mock).mockReturnValue([appCreatedAccount]);
    revokePassword.mockRejectedValue(new Error('offline'));

    const { result } = renderHook(() => useDeleteAccount());
    await act(async () => { await result.current.mutateAsync('acc1'); });

    expect(dropCredentials).toHaveBeenCalledWith('acc1');
  });

  it('purges local data, then drops credentials and per-account caches', async () => {
    const order: string[] = [];
    clearDb.mockImplementation(async () => { order.push('db'); });
    dropCredentials.mockImplementation(async () => { order.push('credentials'); });

    setCachedContacts('acc1', [{ displayName: 'A', email: 'a@b.c' } as never]);
    storage.set('avatar:acc1', 'file://a.png');

    const { result } = renderHook(() => useDeleteAccount());
    await act(async () => { await result.current.mutateAsync('acc1'); });

    expect(order).toEqual(['db', 'credentials']);
    expect(clearDb).toHaveBeenCalledWith('acc1');
    expect(getCachedContacts('acc1')).toBeNull();
    expect(storage.getString('avatar:acc1')).toBeUndefined();
  });

  it('forgets the subscribed feeds kept in memory', async () => {
    writeSubscriptionFeedCache('feed', 'BEGIN:VCALENDAR', { etag: '"v1"' });

    const { result } = renderHook(() => useDeleteAccount());
    await act(async () => { await result.current.mutateAsync('acc1'); });

    expect(readSubscriptionFeedCache('feed')).toBeUndefined();
  });

  it('clears widget snapshots when the deleted account was the active one', async () => {
    writeAgendaTimeline([{ atIso: new Date().toISOString(), snapshot: { entries: [] } } as never]);
    expect(readAgendaSnapshot()).not.toBeNull();
    useAccountStore.setState({ activeAccountId: 'acc1' });

    const { result } = renderHook(() => useDeleteAccount());
    await act(async () => { await result.current.mutateAsync('acc1'); });

    expect(readAgendaSnapshot()).toBeNull();
    useAccountStore.setState({ activeAccountId: null });
  });

  it('keeps widget snapshots when deleting a non-active account', async () => {
    writeAgendaTimeline([{ atIso: new Date().toISOString(), snapshot: { entries: [] } } as never]);
    useAccountStore.setState({ activeAccountId: 'other-acc' });

    const { result } = renderHook(() => useDeleteAccount());
    await act(async () => { await result.current.mutateAsync('acc1'); });

    expect(readAgendaSnapshot()).not.toBeNull();
    useAccountStore.setState({ activeAccountId: null });
  });

  it('reschedules event alerts after deletion so orphan notifications cannot fire', async () => {
    const { result } = renderHook(() => useDeleteAccount());
    await act(async () => { await result.current.mutateAsync('acc1'); });

    expect(scheduleEventAlerts as jest.Mock).toHaveBeenCalled();
  });

  it('keeps the account when the purge fails, so the rows stay reachable for a retry', async () => {
    clearDb.mockRejectedValue(new Error('timed out'));
    setCachedContacts('acc1', [{ displayName: 'A', email: 'a@b.c' } as never]);

    const { result } = renderHook(() => useDeleteAccount());
    await act(async () => {
      await expect(result.current.mutateAsync('acc1')).rejects.toThrow('timed out');
    });

    expect(dropCredentials).not.toHaveBeenCalled();
    expect(revokePassword).not.toHaveBeenCalled();
    expect(getCachedContacts('acc1')).not.toBeNull();
  });
});
