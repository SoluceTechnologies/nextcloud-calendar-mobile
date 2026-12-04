import { render, fireEvent } from '@testing-library/react-native';

import { AuthLostBanner } from '@/features/calendar/components/AuthLostBanner';
import { useAccountAuthStatus } from '@/features/account/hooks/useAccountAuthStatus';
import { useActiveAccount } from '@/hooks/useAccounts';

const mockPush = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useTheme: () => ({ colors: { danger: '#e00', warning: '#fa0' } }),
}));
jest.mock('@/features/account/hooks/useAccountAuthStatus', () => ({
  useAccountAuthStatus: jest.fn(),
}));
jest.mock('@/hooks/useAccounts', () => ({ useActiveAccount: jest.fn() }));
jest.mock('@/stores/accountStore', () => ({
  useAccountStore: (sel: (s: { activeAccountId: string }) => unknown) => sel({ activeAccountId: 'acc-1' }),
}));

const mockStatus = useAccountAuthStatus as jest.Mock;
const mockAccount = useActiveAccount as jest.Mock;

describe('AuthLostBanner', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAccount.mockReturnValue({ id: 'acc-1', baseUrl: 'https://x', username: 'u', appPassword: 'p' });
  });

  it('is hidden while credentials validate', () => {
    mockStatus.mockReturnValue('valid');
    const { queryByTestId } = render(<AuthLostBanner />);
    expect(queryByTestId('calendar-auth-lost-banner')).toBeNull();
  });

  it('is hidden when the failure is not an auth loss', () => {
    mockStatus.mockReturnValue('unknown');
    const { queryByTestId } = render(<AuthLostBanner />);
    expect(queryByTestId('calendar-auth-lost-banner')).toBeNull();
  });

  it('shows when credentials are lost and navigates to the account screen on tap', () => {
    mockStatus.mockReturnValue('lost');
    const { getByTestId } = render(<AuthLostBanner />);
    fireEvent.press(getByTestId('calendar-auth-lost-banner'));
    expect(mockPush).toHaveBeenCalledWith('/(tabs)/settings/account/acc-1');
  });
});
