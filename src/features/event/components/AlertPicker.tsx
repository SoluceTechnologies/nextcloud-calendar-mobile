import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bell } from 'lucide-react-native';

import { AlarmOffsetPicker } from '@/features/notifications/AlarmOffsetPicker';
import { alarmsSummary } from '@/features/notifications/alerts';
import { useSettingsStore } from '@/stores/settingsStore';
import { Chip } from '@/ui/components';

import { FormRow } from './FormRow';

interface Props {
  value: number[] | undefined;
  allDay: boolean;
  onChange: (value: number[] | undefined) => void;
}

export const AlertPicker = memo(function AlertPicker({ value, allDay, onChange }: Props) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const defaults = useSettingsStore((state) => (allDay ? state.allDayAlerts : state.timedAlerts));

  const summary = value === undefined
    ? `${t('settings.alerts.useDefault')} (${alarmsSummary(defaults, allDay)})`
    : alarmsSummary(value);

  const exclusives = [
    { id: 'default', label: t('settings.alerts.useDefault'), active: value === undefined, select: () => onChange(undefined) },
    { id: 'none', label: t('settings.alerts.none'), active: value?.length === 0, select: () => onChange([]) },
  ];

  return (
    <FormRow
      testID="event-form-alert"
      icon={<Bell />}
      label={t('event.alerts')}
      value={summary}
      expanded={expanded}
      onPress={() => setExpanded((open) => !open)}
    >
      <AlarmOffsetPicker
        wrap
        values={value ?? []}
        onChange={onChange}
        testIDPrefix="event-form-alert"
        leading={exclusives.map(({ id, label, active, select }) => (
          <Chip key={id} testID={`event-form-alert-${id}`} rounded active={active} onPress={select}>{label}</Chip>
        ))}
      />
    </FormRow>
  );
});
