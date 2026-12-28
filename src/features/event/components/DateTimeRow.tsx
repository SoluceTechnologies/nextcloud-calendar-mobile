import { memo, useCallback, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import dayjs from 'dayjs';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import { useTheme } from 'expo-router';

import { useTimeFormat } from '@/hooks/useTimeFormat';
import { useSettingsStore } from '@/stores/settingsStore';
import { AnimatedPressable, Typography } from '@/ui/components';
import { getNativePickerLocale } from '@/utils/i18n';

import { FormRow } from './FormRow';

dayjs.extend(localizedFormat);

type PickerMode = 'date' | 'time';

interface Props {
  label: string;
  value: Date;
  allDay: boolean;
  error?: string;
  testID: string;
  onChange: (date: Date) => void;
}

function withPart(current: Date, picked: Date, mode: PickerMode): Date {
  return mode === 'time'
    ? new Date(current.getFullYear(), current.getMonth(), current.getDate(), picked.getHours(), picked.getMinutes())
    : new Date(picked.getFullYear(), picked.getMonth(), picked.getDate(), current.getHours(), current.getMinutes());
}

function AndroidPickers({ label, value, allDay, testID, onChange }: Omit<Props, 'error'>) {
  const { colors, radius } = useTheme();
  const { use24h, formatTime } = useTimeFormat();
  const [mode, setMode] = useState<PickerMode | null>(null);

  const change = (event: DateTimePickerEvent, picked?: Date) => {
    const pickedMode = mode;
    setMode(null);
    if (event.type === 'dismissed' || !picked || !pickedMode) return;
    onChange(withPart(value, picked, pickedMode));
  };
  const changeRef = useRef(change);
  changeRef.current = change;
  const handleChange = useCallback((event: DateTimePickerEvent, picked?: Date) => changeRef.current(event, picked), []);

  const pill = (pillMode: PickerMode, text: string, pillTestID: string) => (
    <AnimatedPressable
      testID={pillTestID}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${text}`}
      onPress={() => setMode(pillMode)}
      style={[styles.pill, { backgroundColor: colors.background, borderColor: colors.border, borderRadius: radius.sm }]}
    >
      <Typography variant="body1">{text}</Typography>
    </AnimatedPressable>
  );

  return (
    <View style={styles.pills}>
      {pill('date', dayjs(value).format('ddd ll'), testID)}
      {allDay ? null : pill('time', formatTime(value), `${testID}-time`)}
      {mode ? (
        <DateTimePicker key={mode} value={value} mode={mode} is24Hour={use24h} onChange={handleChange} />
      ) : null}
    </View>
  );
}

function IosPicker({ value, allDay, testID, onChange }: Omit<Props, 'error' | 'label'>) {
  const { colors } = useTheme();
  const { use24h, timeFormat } = useTimeFormat();
  const language = useSettingsStore((state) => state.language);
  return (
    <DateTimePicker
      testID={testID}
      value={value}
      mode={allDay ? 'date' : 'datetime'}
      display="compact"
      accentColor={colors.primary}
      locale={timeFormat === 'auto' ? getNativePickerLocale(language) : `${language}-${use24h ? 'GB' : 'US'}`}
      onChange={(_event, picked) => { if (picked) onChange(picked); }}
    />
  );
}

export const DateTimeRow = memo(function DateTimeRow({ label, error, testID, ...picker }: Props) {
  return (
    <FormRow
      label={label}
      error={error}
      testID={testID}
      trailing={Platform.OS === 'ios'
        ? <IosPicker {...picker} testID={testID} />
        : <AndroidPickers {...picker} label={label} testID={testID} />}
    />
  );
});

const styles = StyleSheet.create({
  pills: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', flexShrink: 1, gap: 8 },
  pill: { minHeight: 44, justifyContent: 'center', borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8 },
});
