import { Platform } from 'react-native';
import { useTranslation } from 'react-i18next';

import { SettingsPage } from '@/features/settings/components/SettingsPage';
import { MonthWidgetSettings } from '@/features/settings/components/MonthWidgetSettings';
import { WidgetCalendarSettings } from '@/features/settings/components/WidgetCalendarSettings';

export default function WidgetSettingsScreen() {
  const { t } = useTranslation();
  return (
    <SettingsPage title={t('settings.widgets.title')}>
      {Platform.OS === 'android' && <MonthWidgetSettings />}
      <WidgetCalendarSettings />
    </SettingsPage>
  );
}
