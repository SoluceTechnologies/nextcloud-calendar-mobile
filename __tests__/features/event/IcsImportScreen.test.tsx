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
let mockAccounts: { id: string; email: string }[] = [];
let mockEvents: unknown[] = [];
let mockError: string | null = null;
const mockCalendars = [
  { id: 'personal', slug: 'personal', displayName: 'Personal', color: '#0082c9' },
  { id: 'work', slug: 'work', displayName: 'Work', color: '#46ba61' },
];
jest.mock('@/hooks/useAccounts', () => ({ useAccounts: () => mockAccounts }));
jest.mock('@/hooks/useCalendars', () => ({ useCalendars: () => ({ data: mockCalendars }) }));
jest.mock('@/features/event/hooks/useMutateEvent', () => ({
  useCreateEvent: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));
jest.mock('@/features/event/hooks/useImportIcs', () => ({
  useImportIcs: () => ({ loading: false, error: mockError, events: mockEvents, originalIcs: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR', icsByUid: new Map(), reload: jest.fn() }),
}));

describe('IcsImportScreen', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await i18n.changeLanguage('en');
    mockAccounts = [];
    mockEvents = [];
    mockError = null;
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

  const event = (uid: string) => ({
    uid, summary: `Event ${uid}`, dtstart: new Date(2026, 11, 29, 14), dtend: new Date(2026, 11, 29, 15), allDay: false, attendees: [],
  });
  const open = (...uids: string[]) => {
    mockAccounts = [{ id: 'account', email: 'me@example.com' }];
    mockEvents = uids.map(event);
    useAccountStore.setState({ activeAccountId: 'account' });
    return render(<IcsImportScreen uri="file:///invite.ics" />, { wrapper: ThemeWrapper });
  };

  it('opens the only event of a file directly', () => {
    const { getByTestId, queryByTestId } = open('one');
    expect(getByTestId('event-form-title').props.value).toBe('Event one');
    expect(queryByTestId('import-all')).toBeNull();
  });

  it('shows the error of an unreadable file, not the event of the previous one', () => {
    mockError = 'parseError';
    const { getByText, queryByTestId } = open('one');
    expect(getByText(i18n.t('import.parseError'))).toBeTruthy();
    expect(queryByTestId('event-form-title')).toBeNull();
  });

  it('opens an event in the calendar chosen above the list, and comes back to the list', () => {
    const { getByTestId, getByText, queryByTestId } = open('one', 'two');
    fireEvent.press(getByTestId('import-calendar'));
    fireEvent.press(getByTestId('import-calendar-work'));
    fireEvent.press(getByText('Event two'));
    expect(getByTestId('event-form-title').props.value).toBe('Event two');
    expect(getByTestId('event-form-calendar').props.accessibilityLabel).toBe('Calendar, Work');
    fireEvent.press(getByTestId('event-form-close'));
    expect(queryByTestId('event-form-title')).toBeNull();
    expect(getByTestId('import-all')).toBeTruthy();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});
