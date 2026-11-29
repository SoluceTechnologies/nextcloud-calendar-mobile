import { useEffect } from 'react';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { AppState, type AppStateStatus } from 'react-native';

import { useAccountStore } from '@/stores/accountStore';
import { EVENT_OBSERVED_COLUMNS } from '@/database/observedColumns';
import { useSettingsStore } from '@/stores/settingsStore';
import { useCalendarStore } from '@/stores/calendarStore';
import { observeTodayEventsQuery } from '@/features/widget/core/readEvents';

import { scheduleEventAlerts } from './scheduleAlerts';
import { handleTalkAlertResponse } from './talkAlert';

const handledResponseKeys = new Set<string>();
const responseKey = (r: Notifications.NotificationResponse): string =>
  `${r.notification.request.identifier}:${r.actionIdentifier}`;

// Default tap routes to the event detail via the deep link carried in the
// notification payload. router.push can race the root Stack mount on cold
// start, so retry briefly.
const pushEventUrl = (url: string, attempt = 0): void => {
  try {
    router.push(url as never);
  } catch {
    if (attempt < 10) setTimeout(() => pushEventUrl(url, attempt + 1), 400);
  }
};

const onAlertResponse = (r: Notifications.NotificationResponse): void => {
  const k = responseKey(r);
  if (handledResponseKeys.has(k)) return;
  handledResponseKeys.add(k);
  const handled = handleTalkAlertResponse(r);
  if (!handled) {
    const url = (r.notification.request.content.data as { url?: unknown })?.url;
    if (typeof url === 'string') pushEventUrl(url);
  }
};

export function useEventAlerts(): void {
  const activeAccountId = useAccountStore((s) => s.activeAccountId);
  const timedAlerts = useSettingsStore((s) => s.timedAlerts);
  const allDayAlerts = useSettingsStore((s) => s.allDayAlerts);
  const talkCallReminder = useSettingsStore((s) => s.talkCallReminder);
  const notifDisabledCalendarIds = useCalendarStore((s) => s.notifDisabledCalendarIds);

  useEffect(() => {
    if (!activeAccountId) return;

    void scheduleEventAlerts();

    const sub = observeTodayEventsQuery(activeAccountId)
      .observeWithColumns(EVENT_OBSERVED_COLUMNS)
      .subscribe(() => {
        void scheduleEventAlerts();
      });

    const onAppState = (status: AppStateStatus) => {
      if (status === 'active') void scheduleEventAlerts();
    };
    const appSub = AppState.addEventListener('change', onAppState);

    const respSub = Notifications.addNotificationResponseReceivedListener(onAlertResponse);
    void Notifications.getLastNotificationResponseAsync().then((r) => {
      if (r) onAlertResponse(r);
    });

    return () => {
      sub.unsubscribe();
      appSub.remove();
      respSub.remove();
    };
  }, [activeAccountId, timedAlerts, allDayAlerts, talkCallReminder, notifDisabledCalendarIds]);
}
