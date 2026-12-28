import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { IcsImportScreen } from '@/features/event/components/IcsImportScreen';
import { useAccountStore } from '@/stores/accountStore';
import i18n from '@/utils/i18n';

import { ThemeWrapper } from '../../helpers/theme';

const mockRouter = { back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => false) };

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => mockRouter,
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('@/features/event/hooks/useLeaveConfirmation', () => ({
  useLeaveConfirmation: () => ({ setDirty: jest.fn(), leaveAfterSave: jest.fn(), confirmLeave: (leave: () => void) => leave() }),
}));
jest.mock('@/hooks/useAccounts', () => ({ useAccounts: () => [] }));
jest.mock('@/hooks/useCalendars', () => ({ useCalendars: () => ({ data: [] }) }));
jest.mock('@/features/event/hooks/useMutateEvent', () => ({
  useCreateEvent: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));
jest.mock('@/features/event/hooks/useImportIcs', () => ({
  useImportIcs: () => ({ loading: false, error: null, events: [], originalIcs: '', reload: jest.fn() }),
}));

describe('IcsImportScreen', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await i18n.changeLanguage('en');
    useAccountStore.setState({ activeAccountId: null });
  });

  it('goes to the calendar when opened from a file with nothing to go back to', () => {
    const { getByText } = render(<IcsImportScreen uri="content://downloads/invite.ics" />, { wrapper: ThemeWrapper });
    fireEvent.press(getByText(i18n.t('import.back')));
    expect(mockRouter.back).not.toHaveBeenCalled();
    expect(mockRouter.replace).toHaveBeenCalledWith('/(tabs)/calendar');
  });

  it('goes back when there is a screen to return to', () => {
    mockRouter.canGoBack.mockReturnValueOnce(true);
    const { getByText } = render(<IcsImportScreen uri="content://downloads/invite.ics" />, { wrapper: ThemeWrapper });
    fireEvent.press(getByText(i18n.t('import.back')));
    expect(mockRouter.back).toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});
