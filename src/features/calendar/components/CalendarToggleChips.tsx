import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from 'expo-router';

import { useCalendarStore } from '@/stores/calendarStore';
import { AnimatedPressable, Typography } from '@/ui/components';
import type { CalendarMeta } from '@/types';

interface Props {
  calendars: CalendarMeta[];
}

function ToggleChip({ calendar, hidden, onToggle }: { calendar: CalendarMeta; hidden: boolean; onToggle: () => void }) {
  const { colors, radius } = useTheme();
  const { t } = useTranslation();

  return (
    <AnimatedPressable
      testID={`calendar-toggle-${calendar.slug}`}
      accessibilityRole="button"
      accessibilityState={{ selected: !hidden }}
      accessibilityLabel={t(hidden ? 'calendar.showCalendar' : 'calendar.hideCalendar', { name: calendar.displayName })}
      hitSlop={{ top: 8, bottom: 8 }}
      onPress={onToggle}
      style={[
        styles.chip,
        {
          borderRadius: radius.pill,
          backgroundColor: hidden ? 'transparent' : colors.chip,
          borderColor: colors.border,
        },
      ]}
    >
      <View
        style={[
          styles.dot,
          hidden
            ? { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: calendar.color }
            : { backgroundColor: calendar.color },
        ]}
      />
      <Typography
        variant="caption"
        color={hidden ? colors.textSecondary : colors.text}
        numberOfLines={1}
        style={styles.label}
      >
        {calendar.displayName}
      </Typography>
    </AnimatedPressable>
  );
}

function CalendarToggleChipsImpl({ calendars }: Props) {
  const hiddenCalendarIds = useCalendarStore((s) => s.hiddenCalendarIds);
  const toggleCalendarVisibility = useCalendarStore((s) => s.toggleCalendarVisibility);
  const hiddenSet = useMemo(() => new Set(hiddenCalendarIds), [hiddenCalendarIds]);

  if (calendars.length <= 1) return null;

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
      {calendars.map((cal) => (
        <ToggleChip
          key={cal.id}
          calendar={cal}
          hidden={hiddenSet.has(cal.id)}
          onToggle={() => toggleCalendarVisibility(cal.id)}
        />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: 12, paddingBottom: 8, gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 4,
    borderWidth: 1,
    maxWidth: 140,
  },
  dot: { width: 10, height: 10, borderRadius: 5 },
  label: { flexShrink: 1 },
});

export const CalendarToggleChips = React.memo(CalendarToggleChipsImpl);
