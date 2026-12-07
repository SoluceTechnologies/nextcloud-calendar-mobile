import { useTranslation } from 'react-i18next';

import { useSettingsStore } from '@/stores/settingsStore';
import { refreshWidgets } from '@/features/widget';
import { Select, Stack, Typography, type SelectOption } from '@/ui/components';

const cardOuter = { marginHorizontal: 16, marginBottom: 12 };

const MAX_EVENTS_CHOICES = [1, 2, 3, 4, 5, 6];

export function MonthWidgetSettings() {
  const { t } = useTranslation();
  const maxEvents = useSettingsStore((s) => s.monthWidgetMaxEvents);
  const setMaxEvents = useSettingsStore((s) => s.setMonthWidgetMaxEvents);

  const options: SelectOption<number | null>[] = [
    { value: null, label: t('settings.widgets.monthEventsAuto') },
    ...MAX_EVENTS_CHOICES.map((count) => ({ value: count, label: String(count) })),
  ];

  return (
    <Stack card gap={12} padding={16} hAlign="stretch" style={cardOuter}>
      <Stack gap={2}>
        <Typography variant="body1">{t('settings.widgets.monthEvents')}</Typography>
        <Typography variant="caption" color="secondary">{t('settings.widgets.monthEventsHint')}</Typography>
      </Stack>
      <Select<number | null>
        value={maxEvents}
        options={options}
        accessibilityLabel={t('settings.widgets.monthEvents')}
        onChange={(value) => {
          setMaxEvents(value);
          void refreshWidgets();
        }}
      />
    </Stack>
  );
}
