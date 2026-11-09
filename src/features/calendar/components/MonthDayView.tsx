import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, TouchableOpacity, FlatList, StyleSheet,
  useWindowDimensions, type LayoutChangeEvent,
} from 'react-native';
import dayjs from 'dayjs';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import { useTranslation } from 'react-i18next';
import { useTheme } from 'expo-router';
import { Square, SquareCheck } from 'lucide-react-native';
import { eventCoversDay, eventDayKeys, buildMonthGrid } from '../utils/monthLayout';
import InfinitePager, { type InfinitePagerImperativeApi } from 'react-native-infinite-pager';
import { useSettingsStore, type MonthViewStyle } from '@/stores/settingsStore';
import { useTimeFormat } from '@/hooks/useTimeFormat';
import { useAccountStore } from '@/stores/accountStore';
import { useActiveAccount } from '@/hooks/useAccounts';
import { isEventPending } from '@/utils/eventPending';
import type { CalendarEvent } from '@/types';
import { MonthGridPage } from './MonthGridPage';

dayjs.extend(localizedFormat);

const MAX_ANIMATED_JUMP_MONTHS = 2;

interface Props {
  date: Date;
  events: CalendarEvent[];
  weekStartsOn: 0 | 1;
  jump: { nonce: number; target: Date };
  onSelectDate: (d: Date) => void;
  onMonthChange: (d: Date) => void;
  onPressEvent: (e: CalendarEvent) => void;
  onPressCell: (d: Date) => void;
  variant: MonthViewStyle;
  onOpenDay: (day: Date) => void;
}

function monthDiff(from: Date, to: Date): number {
  return (dayjs(to).year() - dayjs(from).year()) * 12 + (dayjs(to).month() - dayjs(from).month());
}

interface MonthGridProps {
  weeks: (dayjs.Dayjs | null)[][];
  selected: dayjs.Dayjs;
  today: dayjs.Dayjs;
  dotMap: Map<string, Set<string>>;
  colors: ReturnType<typeof useTheme>['colors'];
  onDayPress: (d: dayjs.Dayjs) => void;
  onPressCell: (d: Date) => void;
}

const MonthGrid = memo(function MonthGrid({
  weeks, selected, today, dotMap, colors, onDayPress, onPressCell,
}: MonthGridProps) {
  return (
    <View style={styles.monthPage}>
      {weeks.map((week, wi) => (
        <View key={wi} style={styles.weekRow}>
          {week.map((d, di) => {
            if (d === null) {
              return <View key={di} style={styles.dayCell} />;
            }
            const key = d.format('YYYY-MM-DD');
            const isToday = d.isSame(today, 'day');
            const isSelected = d.isSame(selected, 'day');
            const dots = Array.from(dotMap.get(key) ?? []).slice(0, 3);

            return (
              <TouchableOpacity
                key={di}
                testID={`month-day-${d.format('YYYY-MM-DD')}`}
                style={styles.dayCell}
                onPress={() => onDayPress(d)}
                onLongPress={() => onPressCell(d.toDate())}
              >
                <View style={[
                  styles.dayCircle,
                  { backgroundColor: isSelected ? colors.primary : 'transparent' },
                  { borderWidth: isToday && !isSelected ? 1.5 : 0, borderColor: colors.primary },
                ]}>
                  <Text
                    numberOfLines={1}
                    allowFontScaling={false}
                    style={[
                      styles.dayNumber,
                      { color: isSelected
                        ? colors.primaryText
                        : isToday
                          ? colors.primary
                          : colors.text, fontWeight: isSelected || isToday ? '700' : '400' },
                    ]}>
                    {d.date()}
                  </Text>
                </View>
                <View style={styles.dotsRow}>
                  {dots.map((color, ci) => (
                    <View key={ci} style={[styles.dot, { backgroundColor: color }]} />
                  ))}
                </View>
              </TouchableOpacity>
            );
          })}
        </View>
      ))}
    </View>
  );
});

function MonthDayViewImpl({
  date, events, weekStartsOn, jump, onSelectDate, onMonthChange, onPressEvent, onPressCell, variant, onOpenDay,
}: Props) {
  const isGrid = variant === 'grid';
  const theme = useTheme();
  const { t } = useTranslation();
  const language = useSettingsStore((s) => s.language);
  const { formatTime } = useTimeFormat();
  const activeAccountId = useAccountStore((s) => s.activeAccountId);
  const activeAccount = useActiveAccount(activeAccountId);
  const { height } = useWindowDimensions();

  const selected = useMemo(() => dayjs(date), [date]);

  const dotMap = useMemo(() => {
    const map = new Map<string, Set<string>>();
    if (isGrid) return map;
    const add = (key: string, color: string) => {
      let set = map.get(key);
      if (!set) { set = new Set(); map.set(key, set); }
      set.add(color);
    };

    for (const ev of events) {
      for (const key of eventDayKeys(ev)) add(key, ev.color);
    }
    return map;
  }, [events, isGrid]);

  const dayEvents = useMemo(() => {
    if (isGrid) return [];
    const sel = selected.format('YYYY-MM-DD');
    return events
      .filter((e) => eventCoversDay(e, sel))
      .sort((a, b) => a.dtstart.getTime() - b.dtstart.getTime());
  }, [events, selected, isGrid]);

  const todayKey = dayjs().format('YYYY-MM-DD');
  const today = useMemo(() => dayjs(todayKey), [todayKey]);

  const handleDayPress = useCallback((d: dayjs.Dayjs) => {
    onSelectDate(d.toDate());
  }, [onSelectDate]);

  const dayHeaders = useMemo(() => {
    const headers: string[] = [];
    for (let i = 0; i < 7; i++) {
      const dow = (weekStartsOn + i) % 7;
      headers.push(dayjs().day(dow).locale(language).format('dd'));
    }
    return headers;
  }, [weekStartsOn, language]);

  const gridHeight = height * 0.44;
  const [pagerHeight, setPagerHeight] = useState(0);
  const handlePagerLayout = useCallback((event: LayoutChangeEvent) => {
    const measuredHeight = event.nativeEvent.layout.height;
    if (measuredHeight > 0) setPagerHeight(measuredHeight);
  }, []);
  const [localAnchor, setLocalAnchor] = useState(date);
  const [pagerKey, setPagerKey] = useState(0);
  const pagerRef = useRef<InfinitePagerImperativeApi>(null);
  const localAnchorRef = useRef(localAnchor); localAnchorRef.current = localAnchor;
  const settledIndexRef = useRef(0);
  const jumpTargetRef = useRef<number | null>(null);

  const firstAnchorReset = useRef(true);
  useLayoutEffect(() => {
    if (firstAnchorReset.current) { firstAnchorReset.current = false; return; }
    settledIndexRef.current = 0;
    setPagerKey((k) => k + 1);
  }, [localAnchor]);

  const firstJump = useRef(true);
  useEffect(() => {
    if (firstJump.current) { firstJump.current = false; return; }
    const target = monthDiff(localAnchorRef.current, jump.target);
    const from = settledIndexRef.current;
    if (target === from) return;
    if (Math.abs(target - from) <= MAX_ANIMATED_JUMP_MONTHS) {
      jumpTargetRef.current = target;
      settledIndexRef.current = target;
      pagerRef.current?.setPage(target, { animated: true });
      return;
    }
    setLocalAnchor(jump.target);
  }, [jump]);

  const handlePageChange = useCallback((index: number) => {
    const prev = settledIndexRef.current;
    settledIndexRef.current = index;
    if (jumpTargetRef.current !== null) {
      if (index === jumpTargetRef.current) jumpTargetRef.current = null;
      return;
    }
    if (index === prev) return;
    onMonthChange(dayjs(localAnchorRef.current).add(index, 'month').startOf('month').toDate());
  }, [onMonthChange]);

  const renderPage = useCallback(({ index }: { index: number }) => {
    const pageMonth = dayjs(localAnchor).add(index, 'month');
    if (isGrid) {
      return (
        <MonthGridPage
          year={pageMonth.year()}
          month={pageMonth.month()}
          weekStartsOn={weekStartsOn}
          events={events}
          height={pagerHeight}
          todayKey={todayKey}
          account={activeAccount}
          onOpenDay={onOpenDay}
          onLongPressDay={onPressCell}
        />
      );
    }
    const weeks = buildMonthGrid(pageMonth.year(), pageMonth.month(), weekStartsOn);
    return (
      <MonthGrid
        weeks={weeks}
        selected={selected}
        today={today}
        dotMap={dotMap}
        colors={theme.colors}
        onDayPress={handleDayPress}
        onPressCell={onPressCell}
      />
    );
  }, [
    localAnchor, weekStartsOn, selected, today, dotMap, theme.colors, handleDayPress, onPressCell,
    isGrid, events, pagerHeight, todayKey, onOpenDay,
  ]);

  const header = (
    <View style={styles.dowRow}>
      {dayHeaders.map((label, index) => (
        <Text key={index} style={[styles.dowLabel, { color: theme.colors.textTertiary }]}>{label}</Text>
      ))}
    </View>
  );
  const pager = (
    <InfinitePager
      key={pagerKey}
      ref={pagerRef}
      style={styles.fill}
      pageWrapperStyle={styles.fill}
      renderPage={renderPage}
      onPageChange={handlePageChange}
      pageBuffer={1}
    />
  );

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <View
        style={isGrid
          ? styles.fill
          : [styles.grid, { height: gridHeight, borderBottomColor: theme.colors.border }]}
      >
        {header}
        <View
          testID="month-grid-pager"
          style={styles.pagerWrap}
          onLayout={isGrid ? handlePagerLayout : undefined}
        >
          {pager}
        </View>
      </View>

      {!isGrid && (
        <View style={styles.dayList}>
          <Text style={[styles.dayListHeader, { color: theme.colors.textSecondary }]}>
            {selected.locale(language).format('dddd, LL')}
          </Text>
          {dayEvents.length === 0 ? (
            <Text style={[styles.emptyText, { color: theme.colors.textTertiary }]}>{t('calendar.noEvents')}</Text>
          ) : (
            <FlatList
              data={dayEvents}
              keyExtractor={(e, i) => `${e.calendarId}-${e.uid}-${e.dtstart.getTime()}-${i}`}
              renderItem={({ item }) => {
                const pending = isEventPending(item, activeAccount);
                return (
                <TouchableOpacity
                  style={[
                    styles.eventRow,
                    pending && styles.eventRowPending,
                    { borderLeftColor: item.color, backgroundColor: theme.colors.surface },
                  ]}
                  onPress={() => onPressEvent(item)}
                >
                  <View style={[styles.eventColorBar, { backgroundColor: item.color }]} />
                  {item.isTask && (
                    <View
                      style={styles.taskCheckbox}
                      accessibilityRole="image"
                      accessibilityLabel={
                        item.taskCompleted ? t('task.completed') : t('task.pending')
                      }
                    >
                      {item.taskCompleted
                        ? <SquareCheck size={20} color={item.color} />
                        : <Square size={20} color={theme.colors.textTertiary} />}
                    </View>
                  )}
                  <View style={[styles.eventInfo, item.taskCompleted && styles.eventInfoDone]}>
                    <Text
                      style={[
                        styles.eventTitle,
                        { color: theme.colors.text },
                        item.taskCompleted && styles.doneText,
                      ]}
                      numberOfLines={1}
                    >
                      {item.summary}
                    </Text>
                    <Text style={[styles.eventTime, { color: theme.colors.textSecondary }]}>
                      {item.allDay
                        ? t('calendar.allDay')
                        : `${formatTime(item.dtstart)} – ${formatTime(item.dtend)}`}
                    </Text>
                  </View>
                  {pending && (
                    <View style={styles.pendingDot}>
                      <View style={[styles.pendingDotInner, { backgroundColor: theme.colors.danger }]} />
                    </View>
                  )}
                </TouchableOpacity>
                );
              }}
              contentContainerStyle={{ paddingBottom: 16 }}
            />
          )}
        </View>
      )}
    </View>
  );
}

export const MonthDayView = memo(MonthDayViewImpl);

const styles = StyleSheet.create({
  container: { flex: 1 },
  fill: { flex: 1 },
  grid: { borderBottomWidth: StyleSheet.hairlineWidth },
  dowRow: { flexDirection: 'row', paddingVertical: 6 },
  dowLabel: { flex: 1, textAlign: 'center', fontSize: 11, fontWeight: '600', textTransform: 'uppercase' },
  pagerWrap: { flex: 1 },
  monthPage: { flex: 1 },
  weekRow: { flex: 1, flexDirection: 'row' },
  dayCell: { flex: 1, alignItems: 'center', paddingTop: 2 },
  dayCircle: { width: 32, height: 32, borderRadius: 16, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  dayNumber: { fontSize: 14, textAlign: 'center' },
  dotsRow: { flexDirection: 'row', gap: 2, marginTop: 2 },
  dot: { width: 5, height: 5, borderRadius: 3 },
  dayList: { flex: 1, paddingHorizontal: 16, paddingTop: 12 },
  dayListHeader: { fontSize: 13, fontWeight: '600', marginBottom: 10, textTransform: 'uppercase', letterSpacing: 0.5 },
  emptyText: { fontSize: 15, textAlign: 'center', marginTop: 32 },
  eventRow: { flexDirection: 'row', borderRadius: 8, marginBottom: 8, overflow: 'hidden' },
  eventRowPending: {
    borderStyle: 'dotted',
    borderWidth: 2,
    borderColor: 'rgba(0,0,0,0.15)',
    opacity: 0.85,
  },
  eventColorBar: { width: 4 },
  taskCheckbox: { justifyContent: 'center', paddingHorizontal: 8 },
  pendingDot: { justifyContent: 'center', paddingRight: 10 },
  pendingDotInner: { width: 10, height: 10, borderRadius: 5 },
  eventInfo: { flex: 1, padding: 10 },
  eventInfoDone: { opacity: 0.55 },
  eventTitle: { fontSize: 15, fontWeight: '500' },
  doneText: { textDecorationLine: 'line-through' },
  eventTime: { fontSize: 12, marginTop: 2 },
});
