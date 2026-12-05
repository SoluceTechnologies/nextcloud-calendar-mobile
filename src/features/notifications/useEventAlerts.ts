import { useEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { useAccountStore } from '@/stores/accountStore';
import { EVENT_OBSERVED_COLUMNS } from '@/database/observedColumns';
import { useSettingsStore } from '@/stores/settingsStore';
import { useCalendarStore } from '@/stores/calendarStore';
import { observeTodayEventsQuery } from '@/features/widget/core/readEvents';

import { askAlertPermissionWhenAlertsAreDue, scheduleEventAlerts } from './scheduleAlerts';

function refreshAlerts(): void {
  void askAlertPermissionWhenAlertsAreDue()
    .catch(() => undefined)
    .then(() => scheduleEventAlerts());
}

export function useEventAlerts(): void {
  const activeAccountId = useAccountStore((s) => s.activeAccountId);
  const timedAlerts = useSettingsStore((s) => s.timedAlerts);
  const allDayAlerts = useSettingsStore((s) => s.allDayAlerts);
  const notifDisabledCalendarIds = useCalendarStore((s) => s.notifDisabledCalendarIds);

  useEffect(() => {
    if (!activeAccountId) return;

    refreshAlerts();

    const sub = observeTodayEventsQuery(activeAccountId)
      .observeWithColumns(EVENT_OBSERVED_COLUMNS)
      .subscribe(refreshAlerts);

    const onAppState = (status: AppStateStatus) => {
      if (status === 'active') refreshAlerts();
    };
    const appSub = AppState.addEventListener('change', onAppState);

    return () => {
      sub.unsubscribe();
      appSub.remove();
    };
  }, [activeAccountId, timedAlerts, allDayAlerts, notifDisabledCalendarIds]);
}
