import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { CalendarDays } from 'lucide-react-native';

import type { CalendarMeta } from '@/types';
import { isWritableCalendar } from '@/utils/calendars';
import { Select, type SelectOption } from '@/ui/components';

import { FormRow } from './FormRow';

interface Props {
  calendars: CalendarMeta[];
  selected?: CalendarMeta;
  onChange: (id: string) => void;
  disabled?: boolean;
  hint?: string;
  error?: string;
  testID?: string;
}

export function CalendarRow({ calendars, selected, onChange, disabled = false, hint, error, testID }: Props) {
  const { t } = useTranslation();
  const options = useMemo<SelectOption<string>[]>(() => calendars.filter(isWritableCalendar).map((calendar) => ({
    value: calendar.id,
    label: calendar.displayName,
    leading: () => <View style={[styles.dot, { backgroundColor: calendar.color }]} />,
  })), [calendars]);
  const isLocked = disabled || options.length === 0;
  const problem = error ?? (calendars.length > 0 && options.length === 0 ? t('event.noWritableCalendars') : undefined);

  return (
    <Select
      testID={testID}
      value={selected?.id ?? ''}
      options={options}
      onChange={onChange}
      accessibilityLabel={[t('event.calendar'), selected?.displayName, hint, problem].filter(Boolean).join(', ')}
      disabled={isLocked}
      trigger={
        <FormRow
          icon={<CalendarDays color={selected?.color} />}
          label={selected?.displayName ?? t('event.calendar')}
          opensMenu
          disabled={isLocked}
          hint={hint}
          error={problem}
        />
      }
    />
  );
}

const styles = StyleSheet.create({
  dot: { width: 14, height: 14, borderRadius: 7 },
});
