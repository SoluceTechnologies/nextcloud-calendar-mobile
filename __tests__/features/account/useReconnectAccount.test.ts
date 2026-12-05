import { renderHook, act } from '@testing-library/react-native';

import { useReconnectAccount } from '@/features/account/hooks/useMutateAccount';
import { saveAccount } from '@/services/nextcloud/auth';
import { validateCredentials } from '@/services/nextcloud/caldav';
import type { Account } from '@/types';

jest.mock('@/database/DatabaseProvider', () => ({ ClearDatabaseForAccount: jest.fn() }));
jest.mock('@/services/nextcloud/auth', () => ({ deleteAccount: jest.fn(), saveAccount: jest.fn() }));
jest.mock('@/services/nextcloud/caldav', () => ({ validateCredentials: jest.fn() }));
jest.mock('@/hooks/useAccounts', () => ({ refreshAccounts: jest.fn(async () => []), getAccounts: jest.fn(() => []) }));

const account: Account = {
  id: 'acc1',
  displayName: 'Alice',
  baseUrl: 'https://cloud.example.com',
  username: 'alice',
  appPassword: 'old',
  davUserId: 'alice',
  ownsAppPassword: true,
};

describe('useReconnectAccount', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (validateCredentials as jest.Mock).mockResolvedValue({ davUserId: 'alice' });
  });

  it('records whether the new app password was created by the app', async () => {
    const { result } = renderHook(() => useReconnectAccount(account));

    await act(async () => { await result.current.mutateAsync({ appPassword: 'typed-pw', ownsAppPassword: false }); });

    expect(saveAccount).toHaveBeenCalledWith(expect.objectContaining({ appPassword: 'typed-pw', ownsAppPassword: false }));
  });
});
