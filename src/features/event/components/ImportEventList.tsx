import { memo } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { useTheme } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { CalendarDays, ChevronRight, Repeat } from 'lucide-react-native';

import { eventWhen } from '@/features/event/utils/eventWhen';
import { useTimeFormat } from '@/hooks/useTimeFormat';
import type { CalendarEvent, CalendarMeta } from '@/types';
import { Item, List, Stack, Typography } from '@/ui/components';

import { CalendarRow } from './CalendarRow';

interface Props {
  events: CalendarEvent[];
  onSelect: (event: CalendarEvent) => void;
  calendars: CalendarMeta[];
  targetCalendar?: CalendarMeta;
  onCalendarChange: (id: string) => void;
}

export const ImportEventList = memo(function ImportEventList({
  events, onSelect, calendars, targetCalendar, onCalendarChange,
}: Props) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { formatTime } = useTimeFormat();

  return (
    <FlatList
      data={events}
      keyExtractor={(event) => event.uid}
      ListHeaderComponent={
        <Stack gap={16} style={styles.header}>
          <List>
            <CalendarRow testID="import-calendar" calendars={calendars} selected={targetCalendar} onChange={onCalendarChange} />
          </List>
          <Typography variant="body2" color="secondary">{t('import.selectEvent')}</Typography>
        </Stack>
      }
      contentContainerStyle={styles.content}
      renderItem={({ item: event, index }) => {
        const EventIcon = event.rrule ? Repeat : CalendarDays;
        return (
          <View
            style={[
              { backgroundColor: colors.item, borderColor: colors.border },
              index === 0 && styles.first,
              index === events.length - 1 ? styles.last : styles.separated,
            ]}
          >
            <Item
              testID={`import-event-${index}`}
              leading={<EventIcon size={20} color={colors.textSecondary} />}
              trailing={<ChevronRight size={20} color={colors.textTertiary} />}
              title={event.summary || t('import.untitledEvent')}
              description={eventWhen(event, formatTime)}
              onPress={() => onSelect(event)}
            />
          </View>
        );
      }}
    />
  );
});

const styles = StyleSheet.create({
  header: { paddingTop: 8, paddingBottom: 12 },
  content: { paddingHorizontal: 16, paddingBottom: 16 },
  first: { borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  last: { borderBottomLeftRadius: 16, borderBottomRightRadius: 16 },
  separated: { borderBottomWidth: StyleSheet.hairlineWidth },
});
