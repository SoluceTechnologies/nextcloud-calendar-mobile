import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { ThemeWrapper } from '../helpers/theme';
import { NotificationSettings } from '@/features/settings/components/NotificationSettings';
import { useSettingsStore } from '@/stores/settingsStore';
import i18n from '@/utils/i18n';

const mockHasAlertPermission = jest.fn();
const mockRequestAlertPermission = jest.fn();
const mockScheduleEventAlerts = jest.fn();

jest.mock('@/features/notifications/scheduleAlerts', () => ({
  hasAlertPermission: () => mockHasAlertPermission(),
  requestAlertPermission: () => mockRequestAlertPermission(),
  scheduleEventAlerts: () => mockScheduleEventAlerts(),
}));

jest.mock('@/features/widget', () => ({ refreshWidgets: jest.fn() }));
jest.mock('@/features/widget/surfaces/liveActivity', () => ({
  liveActivity: {
    isSupported: () => false,
    clear: jest.fn(),
    requestPermission: jest.fn(),
  },
}));

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

jest.mock('expo-router', () => {
  const React = require('react');
  return {
    ...jest.requireActual('expo-router'),
    useFocusEffect: (callback: () => void) => React.useEffect(callback, [callback]),
  };
});

const permissionWarning = 'Notifications are turned off for this app.';

describe('NotificationSettings', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    mockHasAlertPermission.mockResolvedValue(true);
    mockRequestAlertPermission.mockResolvedValue(true);
    await i18n.changeLanguage('en');
    useSettingsStore.setState({
      language: 'en',
      liveActivityEnabled: false,
      timedAlerts: [],
      allDayAlerts: [],
    });
  });

  it('warns when configured alerts cannot fire because permission is denied', async () => {
    mockHasAlertPermission.mockResolvedValue(false);
    useSettingsStore.setState({ timedAlerts: [10] });

    const { findByText, getByText } = render(<NotificationSettings />, { wrapper: ThemeWrapper });

    expect(await findByText(permissionWarning)).toBeTruthy();
    expect(getByText('Open system settings')).toBeTruthy();
  });



  it('shows only one warning when live activities and alerts share the denied permission', async () => {
    mockHasAlertPermission.mockResolvedValue(false);
    useSettingsStore.setState({ liveActivityEnabled: true, timedAlerts: [10] });

    const { queryAllByText } = render(<NotificationSettings />, { wrapper: ThemeWrapper });
    await waitFor(() => expect(queryAllByText(permissionWarning)).toHaveLength(1));
  });

  it('warns immediately when enabling an alert but the permission request is denied', async () => {
    mockRequestAlertPermission.mockResolvedValue(false);

    const { findByText, getByText } = render(<NotificationSettings />, { wrapper: ThemeWrapper });
    fireEvent.press(getByText('10 minutes before'));

    expect(await findByText(permissionWarning)).toBeTruthy();
    expect(mockRequestAlertPermission).toHaveBeenCalled();
    expect(mockScheduleEventAlerts).toHaveBeenCalled();
  });

  it('does not warn when no alert is configured, even if permission is denied', async () => {
    mockHasAlertPermission.mockResolvedValue(false);

    const { queryByText } = render(<NotificationSettings />, { wrapper: ThemeWrapper });
    await waitFor(() => expect(mockHasAlertPermission).toHaveBeenCalled());
    await act(async () => {});

    expect(queryByText(permissionWarning)).toBeNull();
  });

  it('does not warn when permission is granted', async () => {
    useSettingsStore.setState({ timedAlerts: [10] });

    const { queryByText } = render(<NotificationSettings />, { wrapper: ThemeWrapper });
    await waitFor(() => expect(mockHasAlertPermission).toHaveBeenCalled());
    await act(async () => {});

    expect(queryByText(permissionWarning)).toBeNull();
  });
});
