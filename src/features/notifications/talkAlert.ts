import * as Notifications from 'expo-notifications';
import i18n from '@/utils/i18n';

import { openTalkRoom } from '@/features/event/utils/openTalkRoom';
import { useSettingsStore } from '@/stores/settingsStore';

export const ALERT_TALK_CATEGORY = 'event-alert-talk';
export const ALERT_JOIN_ACTION = 'join-call';

// "Join call" button on reminders for talk-linked events — re-registered on
// every reschedule so the label follows the app language.
export async function registerTalkAlertCategory(): Promise<void> {
  try {
    await Notifications.setNotificationCategoryAsync(ALERT_TALK_CATEGORY, [
      {
        identifier: ALERT_JOIN_ACTION,
        buttonTitle: i18n.t('notifications.joinCall'),
        options: { opensAppToForeground: true },
      },
    ]);
  } catch (error) {
    if (__DEV__) console.warn('[alerts] talk category registration failed', error);
  }
}

// Returns true when the response was consumed here.
export function handleTalkAlertResponse(r: Notifications.NotificationResponse): boolean {
  if (r.actionIdentifier !== ALERT_JOIN_ACTION) return false;
  const talkUrl = (r.notification.request.content.data as { talkUrl?: unknown })?.talkUrl;
  if (typeof talkUrl !== 'string') return false;
  void openTalkRoom(talkUrl, useSettingsStore.getState().talkOpenMode);
  return true;
}
