import React from 'react';
import { act, render } from '@testing-library/react-native';
import { ThemeProvider } from 'expo-router';

import EditEventScreen from '../../app/event/edit/[uid]';
import { lightTheme } from '../../src/theme';
import { useAccountStore } from '../../src/stores/accountStore';
import { goBackOrHome } from '../../src/utils/navigationGuard';
import type { CalendarEvent } from '../../src/types';

const opened = {
  uid: 'lunch',
  calendarId: 'personal',
  summary: 'Lunch',
  dtstart: new Date('2026-12-28T11:00:00Z'),
  dtend: new Date('2026-12-28T12:00:00Z'),
  attendees: [],
  isRecurring: false,
} as unknown as CalendarEvent;

let mockEvent: CalendarEvent | null = opened;
let mockSubmit: (input: unknown) => Promise<void>;
const mockUpdate = jest.fn();
const mockLeaveAfterSave = jest.fn((leave: () => void) => leave());

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useLocalSearchParams: () => ({ uid: 'lunch' }),
  useRouter: () => ({ back: jest.fn() }),
}));
jest.mock('../../src/features/event/hooks/useLeaveConfirmation', () => ({
  useLeaveConfirmation: () => ({ setDirty: jest.fn(), leaveAfterSave: mockLeaveAfterSave, confirmLeave: jest.fn() }),
}));
jest.mock('../../src/utils/navigationGuard', () => ({ goBackOrHome: jest.fn() }));
jest.mock('../../src/database/useEventByUid', () => ({ useEventByUid: () => mockEvent }));
jest.mock('../../src/hooks/useCalendars', () => ({ useCalendars: () => ({ data: [{ id: 'personal' }] }) }));
jest.mock('../../src/hooks/useAccounts', () => ({ useAccounts: () => [{ id: 'acc-1', username: 'alice', baseUrl: 'https://cloud.example.com' }] }));
jest.mock('../../src/features/event/hooks/useMutateEvent', () => ({
  useUpdateEvent: () => ({ mutateAsync: mockUpdate, isPending: false }),
}));
jest.mock('../../src/features/event/components/EventForm', () => ({
  EventForm: ({ onSubmit }: { onSubmit: (input: unknown) => Promise<void> }) => {
    mockSubmit = onSubmit;
    return require('react').createElement(require('react-native').Text, null, 'draft');
  },
}));

const screen = () => <ThemeProvider value={lightTheme}><EditEventScreen /></ThemeProvider>;

describe('EditEventScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockEvent = opened;
    useAccountStore.setState({ activeAccountId: 'acc-1' });
  });

  it('saves against the version the form was opened with, even after a sync', async () => {
    mockUpdate.mockResolvedValue('saved');
    const { rerender } = render(screen());
    mockEvent = { ...opened, summary: 'Changed on the web' };
    rerender(screen());

    await act(() => mockSubmit({ summary: 'Draft' }));

    expect(mockUpdate.mock.calls[0][0].event).toBe(opened);
    expect(mockLeaveAfterSave).toHaveBeenCalledTimes(1);
    expect(goBackOrHome).toHaveBeenCalledTimes(1);
  });

  it('keeps the draft after a conflict and compares once with the newer version', async () => {
    const newer = { ...opened, summary: 'Changed on the web' };
    mockUpdate.mockImplementation(async () => { mockEvent = newer; return 'conflict'; });
    const { rerender, getByText } = render(screen());
    await act(() => mockSubmit({ summary: 'Draft' }));
    expect(goBackOrHome).not.toHaveBeenCalled();
    expect(mockLeaveAfterSave).not.toHaveBeenCalled();
    expect(getByText('draft')).toBeTruthy();

    mockEvent = { ...opened, summary: 'Changed a second time' };
    rerender(screen());
    await act(() => mockSubmit({ summary: 'Draft' }));

    expect(mockUpdate.mock.calls[1][0].event).toBe(newer);
  });

  it('keeps the draft when the opened occurrence disappears', () => {
    const { rerender, getByText } = render(screen());
    mockEvent = null;
    rerender(screen());
    expect(getByText('draft')).toBeTruthy();
  });
});
