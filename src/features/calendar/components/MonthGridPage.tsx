import { memo, useMemo } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import dayjs from 'dayjs';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import { useTranslation } from 'react-i18next';
import { useTheme } from 'expo-router';
import { useSettingsStore } from '@/stores/settingsStore';
import type { CalendarEvent } from '@/types';
import { LONG_PRESS_MS } from '../constants';
import { contrastFor, fadeColor, fadedInk } from '../utils/eventInk';
import { eventAppearance, isPastEvent } from '../utils/eventAppearance';
import { useOwnAddress } from '../hooks/useOwnAddress';
import { TentativeStripes } from './TentativeStripes';
import { dayKey } from '../utils/grid';
import {
  MONTH_CHIP_HEIGHT,
  MONTH_LINE_HEIGHT,
  MONTH_NUMBER_AREA,
  layoutWeek,
  linesFor,
  monthWeeks,
  type WeekSegment,
} from '../utils/monthLayout';

dayjs.extend(localizedFormat);

const COLUMN_PERCENT = 100 / 7;

interface Props {
  year: number;
  month: number;
  weekStartsOn: 0 | 1;
  events: CalendarEvent[];
  height: number;
  bottomInset?: number;
  todayKey: string;
  onOpenDay: (day: Date) => void;
  onLongPressDay: (day: Date) => void;
}

function Segment({ segment, dimmed, past, ownAddress, untitled }: {
  segment: WeekSegment;
  dimmed: boolean;
  past: boolean;
  ownAddress: string | undefined;
  untitled: string;
}) {
  const { colors } = useTheme();
  const { event, startColumn, endColumn, lane, continuesLeft, continuesRight } = segment;
  const appearance = eventAppearance(event, ownAddress);
  const faded = past || appearance.struck;
  const color = faded ? fadeColor(event.color, colors.background) : event.color;
  const ink = appearance.outlined
    ? { text: colors.text }
    : faded ? fadedInk(color, colors.background) : contrastFor(color);
  return (
    <View
      style={{
        position: 'absolute',
        top: MONTH_NUMBER_AREA + lane * MONTH_LINE_HEIGHT,
        left: `${startColumn * COLUMN_PERCENT}%`,
        width: `${(endColumn - startColumn + 1) * COLUMN_PERCENT}%`,
        paddingLeft: continuesLeft ? 0 : 2,
        paddingRight: continuesRight ? 0 : 2,
        opacity: dimmed ? 0.5 : 1,
      }}
    >
      <View
        style={[
          styles.chip,
          appearance.outlined
            ? { backgroundColor: colors.background, borderColor: color, borderWidth: 1, borderLeftWidth: 3 }
            : { backgroundColor: color },
          continuesLeft && styles.squareLeft,
          continuesRight && styles.squareRight,
        ]}
      >
        {appearance.tentative && <TentativeStripes color={ink.text} />}
        <Text
          style={[styles.chipText, { color: ink.text }, appearance.struck && styles.chipTextCancelled]}
          numberOfLines={1}
          ellipsizeMode="clip"
          allowFontScaling={false}
        >
          {event.summary || untitled}
        </Text>
      </View>
    </View>
  );
}

function MonthGridPageImpl({
  year, month, weekStartsOn, events, height, bottomInset = 0, todayKey, onOpenDay, onLongPressDay,
}: Props) {
  const theme = useTheme();
  const { t } = useTranslation();
  const language = useSettingsStore((state) => state.language);
  const ownAddress = useOwnAddress();
  const nowTime = Date.now();

  const weeks = useMemo(() => monthWeeks(year, month, weekStartsOn), [year, month, weekStartsOn]);
  const visibleRowHeight = (height - bottomInset) / weeks.length;
  const lines = linesFor(visibleRowHeight);

  const rows = useMemo(() => {
    const firstDay = weeks[0][0];
    const lastDay = weeks[weeks.length - 1][6];
    const pageEnd = new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() + 1);
    const pageEvents = events.filter((event) => event.dtend >= firstDay && event.dtstart < pageEnd);
    return weeks.map((days) => {
      const layout = layoutWeek(days, pageEvents, lines);
      const eventCounts = days.map((_, column) => {
        const drawnCount = layout.segments
          .filter((segment) => segment.startColumn <= column && column <= segment.endColumn).length;
        const hiddenCount = layout.overflows.find((overflow) => overflow.column === column)?.count ?? 0;
        return drawnCount + hiddenCount;
      });
      return { days, layout, eventCounts };
    });
  }, [weeks, events, lines]);

  const { colors } = theme;
  const untitled = t('calendar.noTitle');

  return (
    <View style={styles.page}>
      {rows.map(({ days, layout, eventCounts }, rowIndex) => (
        <View
          key={dayKey(days[0])}
          testID={`month-week-${rowIndex}`}
          style={[
            styles.week,
            { borderTopColor: colors.border },
            height > 0 && {
              flex: 0,
              height: rowIndex === rows.length - 1 ? visibleRowHeight + bottomInset : visibleRowHeight,
            },
          ]}
        >
          {days.map((day, column) => {
            const key = dayKey(day);
            const isToday = key === todayKey;
            const isOutsideMonth = day.getMonth() !== month;
            const date = dayjs(day).locale(language).format('dddd, LL');
            const eventCount = eventCounts[column];
            return (
              <Pressable
                key={key}
                testID={`month-day-${key}`}
                style={[styles.cell, column > 0 && { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.border }]}
                accessibilityRole="button"
                accessibilityLabel={eventCount
                  ? t('calendar.monthCell.a11y', { date, count: eventCount })
                  : t('calendar.monthCell.a11yEmpty', { date })}
                accessibilityHint={t('calendar.monthCell.hint')}
                onPress={() => onOpenDay(day)}
                onLongPress={() => onLongPressDay(day)}
                delayLongPress={LONG_PRESS_MS}
              >
                <View style={[styles.number, isToday && { backgroundColor: colors.primary }]}>
                  <Text
                    allowFontScaling={false}
                    style={[
                      styles.numberText,
                      {
                        color: isToday ? colors.primaryText : isOutsideMonth ? colors.textTertiary : colors.text,
                        fontWeight: isToday ? '700' : '400',
                      },
                    ]}
                  >
                    {day.getDate()}
                  </Text>
                </View>
              </Pressable>
            );
          })}

          {height > 0 && (
            <View
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              {layout.segments.map((segment) => (
                <Segment
                  key={`${segment.event.uid}-${segment.event.dtstart.getTime()}-${segment.startColumn}`}
                  segment={segment}
                  dimmed={days[segment.startColumn].getMonth() !== month
                    && days[segment.endColumn].getMonth() !== month}
                  past={isPastEvent(segment.event, nowTime)}
                  ownAddress={ownAddress}
                  untitled={untitled}
                />
              ))}
              {layout.overflows.map(({ column, count }) => (
                <Text
                  key={`overflow-${column}`}
                  allowFontScaling={false}
                  style={[
                    styles.overflow,
                    {
                      top: MONTH_NUMBER_AREA + (lines - 1) * MONTH_LINE_HEIGHT,
                      left: `${column * COLUMN_PERCENT}%`,
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  +{count}
                </Text>
              ))}
            </View>
          )}
        </View>
      ))}
    </View>
  );
}

export const MonthGridPage = memo(MonthGridPageImpl);

const styles = StyleSheet.create({
  page: { flex: 1 },
  week: { flex: 1, flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth },
  cell: { flex: 1 },
  number: {
    width: 20, height: 20, borderRadius: 10, marginTop: 2,
    alignSelf: 'center', alignItems: 'center', justifyContent: 'center',
  },
  numberText: { fontSize: 12, textAlign: 'center' },
  chip: { height: MONTH_CHIP_HEIGHT, borderRadius: 4, paddingHorizontal: 4, justifyContent: 'center', overflow: 'hidden' },
  squareLeft: { borderTopLeftRadius: 0, borderBottomLeftRadius: 0 },
  squareRight: { borderTopRightRadius: 0, borderBottomRightRadius: 0 },
  chipText: { fontSize: 11, lineHeight: 13, fontWeight: '500' },
  chipTextCancelled: { textDecorationLine: 'line-through' },
  overflow: { position: 'absolute', width: `${COLUMN_PERCENT}%`, paddingLeft: 4, fontSize: 11, lineHeight: 14, fontWeight: '600' },
});
