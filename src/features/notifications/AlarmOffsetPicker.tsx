import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import {
  ALL_DAY_ALERTS,
  TIMED_ALERTS,
  alarmLabel,
} from './alerts';
import { Button, Chip, Dialog, TextField, Typography } from '@/ui/components';

type Unit = 'minutes' | 'hours' | 'days';

const UNIT_FACTOR: Record<Unit, number> = { minutes: 1, hours: 60, days: 1440 };

interface CustomDialogProps {
  visible: boolean;
  allDay: boolean;
  onClose: () => void;
  onAdd: (minutes: number) => void;
}

function CustomAlarmDialog({ visible, allDay, onClose, onAdd }: CustomDialogProps) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState('');
  const [unit, setUnit] = useState<Unit>(allDay ? 'days' : 'minutes');

  const value = parseInt(amount, 10);
  const valid = Number.isInteger(value) && value >= 0;

  function submit() {
    if (!valid) return;
    onAdd(allDay ? value : value * UNIT_FACTOR[unit]);
    setAmount('');
    onClose();
  }

  return (
    <Dialog visible={visible} onClose={onClose}>
      <Typography variant="body1">{t('settings.alerts.customTitle')}</Typography>
      <TextField
        label={t('settings.alerts.customAmount')}
        value={amount}
        onChangeText={setAmount}
        keyboardType="number-pad"
      />
      {!allDay && (
        <View style={styles.unitRow}>
          {(['minutes', 'hours', 'days'] as Unit[]).map((u) => (
            <Chip key={u} rounded small active={unit === u} onPress={() => setUnit(u)}>
              {t(`settings.alerts.units.${u}`)}
            </Chip>
          ))}
        </View>
      )}
      <Button
        variant="primary"
        title={t('settings.alerts.addReminder')}
        disabled={!valid}
        onPress={submit}
      />
    </Dialog>
  );
}

interface Props {
  values: number[];
  onChange: (values: number[]) => void;
  allDay?: boolean;
  leading?: ReactNode;
  wrap?: boolean;
  /** The row gets `${testIDPrefix}-row` and pills `${testIDPrefix}-${minutes}`, for E2E. */
  testIDPrefix?: string;
}

export function AlarmOffsetPicker({ values, onChange, allDay = false, leading, wrap = false, testIDPrefix }: Props) {
  const { t } = useTranslation();
  const [customOpen, setCustomOpen] = useState(false);

  const presets: number[] = ((allDay ? ALL_DAY_ALERTS : TIMED_ALERTS) as (number | null)[]).filter(
    (v): v is number => v !== null,
  );

  function toggle(minutes: number) {
    onChange(
      values.includes(minutes)
        ? values.filter((v) => v !== minutes)
        : [...values, minutes],
    );
  }

  const customValues = values.filter((v) => !presets.includes(v)).sort((a, b) => a - b);
  const pills = [...presets, ...customValues].sort((a, b) => a - b);

  return (
    <View>
      <ScrollView
        horizontal={!wrap}
        scrollEnabled={!wrap}
        testID={testIDPrefix && `${testIDPrefix}-row`}
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.pillRow, wrap && styles.wrap]}
      >
        {leading}
        {pills.map((minutes) => (
          <Chip
            key={minutes}
            testID={testIDPrefix && `${testIDPrefix}-${minutes}`}
            rounded
            active={values.includes(minutes)}
            onPress={() => toggle(minutes)}
          >
            {alarmLabel(minutes, allDay)}
          </Chip>
        ))}
        <Chip rounded onPress={() => setCustomOpen(true)}>{t('settings.alerts.addCustom')}</Chip>
      </ScrollView>
      <CustomAlarmDialog
        visible={customOpen}
        allDay={allDay}
        onClose={() => setCustomOpen(false)}
        onAdd={(minutes) => toggle(minutes)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  pillRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  wrap: { flexWrap: 'wrap' },
  unitRow: { flexDirection: 'row', gap: 8 },
});
