import { act, renderHook, waitFor } from '@testing-library/react-native';

import { useCapabilitiesSync } from '../../src/hooks/useCapabilitiesSync';
import { fetchCapabilities } from '../../src/services/nextcloud/nextcloud';
import { useAccountStore } from '../../src/stores/accountStore';

const mockAccounts = [{ id: 'first' }, { id: 'second' }];

jest.mock('../../src/services/nextcloud/nextcloud', () => ({ fetchCapabilities: jest.fn() }));
jest.mock('../../src/hooks/useAccounts', () => ({
  useActiveAccount: (id: string | null) => mockAccounts.find((account) => account.id === id) ?? null,
}));

const capabilities = { talkEnabled: false, calendarApp: 'unknown' as const };

describe('useCapabilitiesSync', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAccountStore.setState({ activeAccountId: null, capabilities });
    (fetchCapabilities as jest.Mock).mockResolvedValue({ talkEnabled: true });
  });

  it('knows whether the server has Talk right after the first sign-in', async () => {
    renderHook(() => useCapabilitiesSync());
    expect(fetchCapabilities).not.toHaveBeenCalled();
    act(() => useAccountStore.setState({ activeAccountId: 'first' }));
    await waitFor(() => expect(useAccountStore.getState().capabilities.talkEnabled).toBe(true));
  });

  it('asks once for each account that becomes active', async () => {
    useAccountStore.setState({ activeAccountId: 'first' });
    const { rerender } = renderHook(() => useCapabilitiesSync());
    rerender({});
    await act(async () => useAccountStore.setState({ activeAccountId: 'second' }));
    expect((fetchCapabilities as jest.Mock).mock.calls).toEqual([[{ id: 'first' }], [{ id: 'second' }]]);
  });
});
