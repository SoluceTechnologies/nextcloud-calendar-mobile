import * as Notifications from 'expo-notifications';

import { readUpcomingEvents } from '@/features/widget/core/readEvents';
import { askAlertPermissionWhenAlertsAreDue, scheduleEventAlerts } from '@/features/notifications/scheduleAlerts';
import { useCalendarStore } from '@/stores/calendarStore';
import { useSettingsStore } from '@/stores/settingsStore';
import type { CalendarEvent } from '@/types';

jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(async () => undefined),
  getPermissionsAsync: jest.fn(async () => ({ granted: true, status: 'granted' })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true, status: 'granted' })),
  PermissionStatus: { GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined' },
  cancelAllScheduledNotificationsAsync: jest.fn(async () => undefined),
  scheduleNotificationAsync: jest.fn(async () => 'notification-id'),
  AndroidImportance: { HIGH: 4 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));

jest.mock('@/features/widget/core/readEvents', () => ({
  readUpcomingEvents: jest.fn(),
}));

const readUpcomingEventsMock = readUpcomingEvents as jest.MockedFunction<typeof readUpcomingEvents>;
const cancelMock = Notifications.cancelAllScheduledNotificationsAsync as jest.Mock;
const scheduleMock = Notifications.scheduleNotificationAsync as jest.Mock;
const getPermissionsMock = Notifications.getPermissionsAsync as jest.Mock;
const requestPermissionsMock = Notifications.requestPermissionsAsync as jest.Mock;

function timedEvent(location: string): CalendarEvent {
  const start = new Date(2026, 7, 10, 10, 0);
  return {
    uid: 'event-1',
    href: 'https://example.test/event-1.ics',
    calendarId: 'calendar',
    accountId: 'account',
    summary: 'Dentist',
    dtstart: start,
    dtend: new Date(2026, 7, 10, 10, 30),
    allDay: false,
    color: '#0082c9',
    location,
    attendees: [],
    isRecurring: false,
  };
}

describe('scheduleEventAlerts dirty checking', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useSettingsStore.setState({ timedAlerts: [15], allDayAlerts: [] });
    useCalendarStore.setState({ notifDisabledCalendarIds: [] });
  });

  it('skips identical rewrites but reschedules when the notification body changes', async () => {
    const now = new Date(2026, 7, 10, 9, 0);
    readUpcomingEventsMock.mockResolvedValue([timedEvent('Room A')]);

    await scheduleEventAlerts(now);
    expect(cancelMock).toHaveBeenCalledTimes(1);
    expect(scheduleMock).toHaveBeenCalledTimes(1);

    await scheduleEventAlerts(now);
    expect(cancelMock).toHaveBeenCalledTimes(1);
    expect(scheduleMock).toHaveBeenCalledTimes(1);

    readUpcomingEventsMock.mockResolvedValue([timedEvent('Room B')]);
    await scheduleEventAlerts(now);

    expect(cancelMock).toHaveBeenCalledTimes(2);
    expect(scheduleMock).toHaveBeenCalledTimes(2);
    expect(scheduleMock.mock.calls[1][0].content.body).toContain('Room B');
  });
});

describe('askAlertPermissionWhenAlertsAreDue', () => {
  const now = new Date(2026, 7, 10, 9, 0);

  beforeEach(() => {
    jest.clearAllMocks();
    useSettingsStore.setState({ timedAlerts: [], allDayAlerts: [] });
    useCalendarStore.setState({ notifDisabledCalendarIds: [] });
    getPermissionsMock.mockResolvedValue({ granted: false, status: 'undetermined' });
  });

  it('asks when never asked and an upcoming event carries an alarm', async () => {
    readUpcomingEventsMock.mockResolvedValue([{ ...timedEvent('Room A'), alarms: [10] }]);
    await askAlertPermissionWhenAlertsAreDue(now);
    expect(requestPermissionsMock).toHaveBeenCalledTimes(1);
  });

  it('asks for the default alerts too', async () => {
    useSettingsStore.setState({ timedAlerts: [15] });
    readUpcomingEventsMock.mockResolvedValue([timedEvent('Room A')]);
    await askAlertPermissionWhenAlertsAreDue(now);
    expect(requestPermissionsMock).toHaveBeenCalledTimes(1);
  });

  it('does not ask when no alert is due', async () => {
    readUpcomingEventsMock.mockResolvedValue([timedEvent('Room A'), { ...timedEvent('Room B'), alarms: [10], status: 'cancelled' }]);
    await askAlertPermissionWhenAlertsAreDue(now);
    expect(requestPermissionsMock).not.toHaveBeenCalled();
  });

  it.each([
    ['denied', false],
    ['granted', true],
  ])('does not ask again once the permission is %s', async (status, granted) => {
    getPermissionsMock.mockResolvedValue({ granted, status });
    readUpcomingEventsMock.mockResolvedValue([{ ...timedEvent('Room A'), alarms: [10] }]);
    await askAlertPermissionWhenAlertsAreDue(now);
    expect(requestPermissionsMock).not.toHaveBeenCalled();
    expect(readUpcomingEventsMock).not.toHaveBeenCalled();
  });

  it('shares one prompt between overlapping calls', async () => {
    readUpcomingEventsMock.mockResolvedValue([{ ...timedEvent('Room A'), alarms: [10] }]);
    await Promise.all([askAlertPermissionWhenAlertsAreDue(now), askAlertPermissionWhenAlertsAreDue(now)]);
    expect(requestPermissionsMock).toHaveBeenCalledTimes(1);
  });
});
