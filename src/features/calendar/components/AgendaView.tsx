import { memo, useRef, useCallback, useMemo, useLayoutEffect, useEffect, forwardRef, useImperativeHandle, useState } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet, type ViewToken,
  type NativeScrollEvent, type NativeSyntheticEvent,
} from 'react-native';
import dayjs from 'dayjs';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import { useTranslation } from 'react-i18next';
import { useTheme } from 'expo-router';
import { HelpCircle, Square, SquareCheck } from 'lucide-react-native';
import type { Theme } from '@/theme';
import type { CalendarEvent } from '@/types';
import { useTimeFormat } from '@/hooks/useTimeFormat';
import {
  AGENDA_FUTURE_DAYS, AGENDA_PAST_DAYS, agendaRowKey, buildAgendaSections,
} from '../utils/agendaSections';
import { useAccountStore } from '@/stores/accountStore';
import { useActiveAccount } from '@/hooks/useAccounts';
import { isEventPending } from '@/utils/eventPending';
import { Chip } from '@/ui/components';

dayjs.extend(localizedFormat);

interface Props {
  events: CalendarEvent[];
  date: Date;
  onPressEvent: (event: CalendarEvent) => void;
  onPressCell: (date: Date) => void;
  onVisibleDateChange?: (date: Date) => void;
}

const HEADER_HEIGHT = 57;
const EVENT_ROW_HEIGHT = 72;

const TODAY_JUMP_GUARD_MS = 500;
const JUMP_VERIFY_WINDOW_MS = 5000;
const JUMP_CHECK_DELAY_MS = 120;

const AGENDA_INITIAL_PAST_DAYS = 30;
const AGENDA_INITIAL_FUTURE_DAYS = 60;
const AGENDA_EXTEND_DAYS = 60;
const AGENDA_EDGE_THRESHOLD_PX = 600;

interface DayHeaderProps {
  sectionDate: Date;
  hasEvents: boolean;
  theme: Theme;
  onPress: (d: Date) => void;
}

const DayHeader = memo(({ sectionDate, hasEvents, theme, onPress }: DayHeaderProps) => {
  const { t } = useTranslation();
  const d = dayjs(sectionDate);
  const isToday = d.isSame(dayjs(), 'day');
  return (
    <TouchableOpacity
      onPress={() => onPress(sectionDate)}
      style={[styles.dayHeader, { backgroundColor: theme.colors.background, borderBottomColor: theme.colors.borderSubtle }]}
      activeOpacity={0.7}
    >
      <View style={[styles.dayBadge, isToday && { backgroundColor: theme.colors.primary }]}>
        <Text style={[styles.dayNum, { color: isToday ? theme.colors.primaryText : theme.colors.text }]}>
          {d.format('D')}
        </Text>
      </View>
      <View>
        <Text style={[styles.dayName, { color: isToday ? theme.colors.primary : theme.colors.textSecondary }]}>
          {d.format('ddd').toUpperCase()}
        </Text>
        {isToday && <Text style={[styles.todayLabel, { color: theme.colors.primary }]}>{t('calendar.today')}</Text>}
      </View>
      {!hasEvents && (
        <Text style={[styles.noEvents, { color: theme.colors.textTertiary }]}>{t('calendar.noEvents')}</Text>
      )}
    </TouchableOpacity>
  );
});

interface EventRowProps {
  event: CalendarEvent;
  theme: Theme;
  onPress: (e: CalendarEvent) => void;
}

const EventRow = memo(({ event, theme, onPress }: EventRowProps) => {
  const { t } = useTranslation();
  const { formatTime } = useTimeFormat();
  const activeAccountId = useAccountStore((s) => s.activeAccountId);
  const activeAccount = useActiveAccount(activeAccountId);
  const pending = isEventPending(event, activeAccount);
  const duration = event.allDay
    ? null
    : (() => {
        const mins = dayjs(event.dtend).diff(dayjs(event.dtstart), 'minute');
        if (mins < 60) return `${mins}m`;
        const h = Math.floor(mins / 60);
        const m = mins % 60;
        return m ? `${h}h ${m}m` : `${h}h`;
      })();

  const allDayLabel = t('calendar.allDay');
  const isCancelled = event.status === 'cancelled';
  const isTentative = event.status === 'tentative';

  return (
    <TouchableOpacity
      style={[
        styles.eventRow,
        { backgroundColor: theme.colors.surface },
        pending && styles.eventRowPending,
      ]}
      onPress={() => onPress(event)}
      activeOpacity={0.75}
    >
      <View style={[styles.colorBar, { backgroundColor: event.color }]} />
      {pending && (
        <View style={styles.pendingIcon} pointerEvents="none">
          <HelpCircle size={16} color={theme.colors.textTertiary} />
        </View>
      )}
      {event.isTask && (
        <View
          style={styles.taskCheckbox}
          accessibilityRole="image"
          accessibilityLabel={
            event.taskCompleted ? t('task.completed') : t('task.pending')
          }
        >
          {event.taskCompleted
            ? <SquareCheck size={20} color={event.color} />
            : <Square size={20} color={theme.colors.textTertiary} />}
        </View>
      )}
      <View style={[styles.eventContent, isCancelled && styles.eventContentCancelled, event.taskCompleted && styles.eventContentDone]}>
        <Text
          style={[
            styles.eventTitle,
            { color: theme.colors.text },
            isCancelled && styles.eventTitleCancelled,
            isTentative && styles.eventTitleTentative,
            event.taskCompleted && styles.doneText,
          ]}
          numberOfLines={1}
        >
          {event.summary || t('calendar.noTitle')}
        </Text>
        <View style={styles.eventMeta}>
          <Text style={[styles.eventTime, { color: theme.colors.textSecondary }]}>
            {event.allDay ? allDayLabel : formatTime(event.dtstart)}
            {!event.allDay && ` – ${formatTime(event.dtend)}`}
          </Text>
          {duration && (
            <Text style={[styles.eventDuration, { color: theme.colors.textTertiary }]}>{duration}</Text>
          )}
          {event.location ? (
            <Text style={[styles.eventLocation, { color: theme.colors.textTertiary }]} numberOfLines={1}>
              · {event.location}
            </Text>
          ) : null}
          {pending && (
            <Chip small rounded testID={`agenda-invitation-${event.uid}`} disabled>
              {t('event.invitationBadge')}
            </Chip>
          )}
        </View>
      </View>
    </TouchableOpacity>
  );
});

export interface AgendaViewHandle {
  scrollToToday: () => void;
}

type Row =
  | { type: 'header'; key: string; date: Date; hasEvents: boolean }
  | { type: 'item'; key: string; date: Date; event: CalendarEvent };

const AgendaViewImpl = forwardRef<AgendaViewHandle, Props>(function AgendaView(
  { events, onPressEvent, onPressCell, onVisibleDateChange }, ref
) {
  const theme = useTheme();
  const listRef = useRef<FlatList<Row>>(null);
  const todayKey = dayjs().format('YYYY-MM-DD');
  const [rangeDays, setRangeDays] = useState({
    past: AGENDA_INITIAL_PAST_DAYS,
    future: AGENDA_INITIAL_FUTURE_DAYS,
  });
  const rangeDaysRef = useRef(rangeDays);
  const extensionPendingRef = useRef({ past: false, future: false });

  const { rows, stickyIndices, offsets, todayIndex } = useMemo(() => {
    const today = dayjs();
    const sections = buildAgendaSections(
      events,
      today.subtract(rangeDays.past, 'day').toDate(),
      today.add(rangeDays.future, 'day').toDate(),
    );
    const out: Row[] = [];
    const sticky: number[] = [];
    const offs: number[] = [];
    let y = 0;
    let todayIdx = 0;
    for (const s of sections) {
      if (s.key === todayKey) todayIdx = out.length;
      sticky.push(out.length);
      offs.push(y);
      y += HEADER_HEIGHT;
      out.push({ type: 'header', key: s.key, date: s.date, hasEvents: s.data.length > 0 });
      for (const e of s.data) {
        offs.push(y);
        y += EVENT_ROW_HEIGHT;
        out.push({ type: 'item', key: s.key, date: s.date, event: e });
      }
    }
    return { rows: out, stickyIndices: sticky, offsets: offs, todayIndex: todayIdx };
  }, [events, todayKey, rangeDays]);

  const getItemLayout = useCallback((data: ArrayLike<Row> | null | undefined, index: number) => ({
    length: data?.[index]?.type === 'header' ? HEADER_HEIGHT : EVENT_ROW_HEIGHT,
    offset: offsets[index] ?? 0,
    index,
  }), [offsets]);

  const extendPast = useCallback(() => {
    if (extensionPendingRef.current.past || rangeDaysRef.current.past >= AGENDA_PAST_DAYS) return;
    extensionPendingRef.current.past = true;
    setRangeDays((current) => (
      current.past >= AGENDA_PAST_DAYS
        ? current
        : { ...current, past: Math.min(AGENDA_PAST_DAYS, current.past + AGENDA_EXTEND_DAYS) }
    ));
  }, []);

  const extendFuture = useCallback(() => {
    if (extensionPendingRef.current.future || rangeDaysRef.current.future >= AGENDA_FUTURE_DAYS) return;
    extensionPendingRef.current.future = true;
    setRangeDays((current) => (
      current.future >= AGENDA_FUTURE_DAYS
        ? current
        : { ...current, future: Math.min(AGENDA_FUTURE_DAYS, current.future + AGENDA_EXTEND_DAYS) }
    ));
  }, []);

  const scrollYRef = useRef(offsets[todayIndex] ?? 0);
  const anchorRef = useRef({ key: todayKey, delta: 0 });
  const layoutRef = useRef({ rows, offsets });
  const userScrollingRef = useRef(false);
  const hasUserScrolledRef = useRef(false);
  const pendingJumpRef = useRef<{ key: string; delta: number; expiresAt: number } | null>(null);

  const onScrollBeginDrag = useCallback(() => {
    pendingJumpRef.current = null;
    userScrollingRef.current = true;
    hasUserScrolledRef.current = true;
  }, []);
  const onMomentumScrollBegin = useCallback(() => {
    if (!pendingJumpRef.current) userScrollingRef.current = true;
  }, []);
  const onUserScrollEnd = useCallback(() => { userScrollingRef.current = false; }, []);
  const handleEndReached = useCallback(() => {
    if (hasUserScrolledRef.current) extendFuture();
  }, [extendFuture]);

  const jumpTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const offsetForKey = useCallback((key: string): number | null => {
    const { rows: r, offsets: o } = layoutRef.current;
    const idx = r.findIndex((row) => row.type === 'header' && row.key === key);
    return idx >= 0 ? o[idx] : null;
  }, []);

  const issuePendingJump = useCallback(() => {
    const pending = pendingJumpRef.current;
    if (!pending || userScrollingRef.current) return;
    const headerOffset = offsetForKey(pending.key);
    if (headerOffset == null) {
      pendingJumpRef.current = null;
      return;
    }
    const target = headerOffset + pending.delta;
    anchorRef.current = { key: pending.key, delta: pending.delta };
    listRef.current?.scrollToOffset({ offset: target, animated: false });
  }, [offsetForKey]);

  const scheduleJumpCheck = useCallback(() => {
    if (jumpTimerRef.current) return;
    jumpTimerRef.current = setTimeout(() => {
      jumpTimerRef.current = null;
      const pending = pendingJumpRef.current;
      if (!pending) return;
      const headerOffset = offsetForKey(pending.key);
      const target = headerOffset == null ? null : headerOffset + pending.delta;
      const landed = target != null && Math.abs(scrollYRef.current - target) < 2;
      if (landed || userScrollingRef.current || Date.now() > pending.expiresAt) {
        pendingJumpRef.current = null;
        return;
      }
      issuePendingJump();
      scheduleJumpCheck();
    }, JUMP_CHECK_DELAY_MS);
  }, [offsetForKey, issuePendingJump, extendPast, extendFuture]);

  useEffect(() => () => {
    if (jumpTimerRef.current) clearTimeout(jumpTimerRef.current);
  }, []);

  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = e.nativeEvent.contentOffset.y;
    const visibleEnd = y + (e.nativeEvent.layoutMeasurement?.height ?? 0);
    const contentHeight = e.nativeEvent.contentSize?.height ?? 0;
    scrollYRef.current = y;
    if (userScrollingRef.current) {
      if (y < AGENDA_EDGE_THRESHOLD_PX) extendPast();
      if (contentHeight > 0 && contentHeight - visibleEnd < AGENDA_EDGE_THRESHOLD_PX) extendFuture();
    }
    const pending = pendingJumpRef.current;
    if (pending) {
      const headerOffset = offsetForKey(pending.key);
      const target = headerOffset == null ? null : headerOffset + pending.delta;
      if (userScrollingRef.current || target == null || Math.abs(y - target) < 2 || Date.now() > pending.expiresAt) {
        pendingJumpRef.current = null;
      } else {
        issuePendingJump();
        return;
      }
    }
    if (!userScrollingRef.current) return;
    const { rows: r, offsets: o } = layoutRef.current;
    let i = upperBound(o, y) - 1;
    while (i > 0 && r[i].type !== 'header') i--;
    if (r[i]) anchorRef.current = { key: r[i].key, delta: y - o[i] };
  }, [offsetForKey, issuePendingJump]);

  useLayoutEffect(() => {
    rangeDaysRef.current = rangeDays;
    extensionPendingRef.current.past = false;
    extensionPendingRef.current.future = false;
    layoutRef.current = { rows, offsets };
    const anchor = anchorRef.current;
    const idx = rows.findIndex((r) => r.type === 'header' && r.key === anchor.key);
    if (idx < 0) return;
    const y = offsets[idx] + anchor.delta;
    if (Math.abs(y - scrollYRef.current) < 1) return;
    listRef.current?.scrollToOffset({ offset: y, animated: false });
    if (!userScrollingRef.current) {
      pendingJumpRef.current = {
        key: anchor.key,
        delta: anchor.delta,
        expiresAt: Date.now() + JUMP_VERIFY_WINDOW_MS,
      };
      scheduleJumpCheck();
    }
  }, [rows, offsets, rangeDays, scheduleJumpCheck]);

  const initialIndexRef = useRef(todayIndex);
  const todayKeyRef = useRef(todayKey);
  todayKeyRef.current = todayKey;
  const lastJumpAtRef = useRef(0);

  useImperativeHandle(ref, () => ({
    scrollToToday: () => {
      const now = Date.now();
      if (now - lastJumpAtRef.current < TODAY_JUMP_GUARD_MS) return;
      lastJumpAtRef.current = now;
      userScrollingRef.current = false;
      pendingJumpRef.current = { key: todayKeyRef.current, delta: 0, expiresAt: now + JUMP_VERIFY_WINDOW_MS };
      issuePendingJump();
      scheduleJumpCheck();
    },
  }), [issuePendingJump, scheduleJumpCheck]);

  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 50 });
  const onVisibleRef = useRef(onVisibleDateChange);
  onVisibleRef.current = onVisibleDateChange;
  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    if (!userScrollingRef.current) return;
    const row = viewableItems[0]?.item as Row | undefined;
    if (row) onVisibleRef.current?.(row.date);
  }, []);

  const renderRow = useCallback(({ item }: { item: Row }) => (
    item.type === 'header'
      ? <DayHeader sectionDate={item.date} hasEvents={item.hasEvents} theme={theme} onPress={onPressCell} />
      : <EventRow event={item.event} theme={theme} onPress={onPressEvent} />
  ), [theme, onPressCell, onPressEvent]);

  const keyExtractor = useCallback((item: Row) => (
    item.type === 'header' ? `h-${item.key}` : agendaRowKey(item.key, item.event)
  ), []);

  return (
    <FlatList<Row>
      ref={listRef}
      data={rows}
      keyExtractor={keyExtractor}
      renderItem={renderRow}
      getItemLayout={getItemLayout}
      initialScrollIndex={initialIndexRef.current}
      stickyHeaderIndices={stickyIndices}
      initialNumToRender={20}
      maxToRenderPerBatch={16}
      windowSize={9}
      style={{ flex: 1, backgroundColor: theme.colors.background }}
      contentContainerStyle={{ paddingBottom: 80 }}
      onScroll={onScroll}
      onEndReached={handleEndReached}
      onEndReachedThreshold={0.5}
      onScrollBeginDrag={onScrollBeginDrag}
      onScrollEndDrag={onUserScrollEnd}
      onMomentumScrollBegin={onMomentumScrollBegin}
      onMomentumScrollEnd={onUserScrollEnd}
      onContentSizeChange={issuePendingJump}
      onLayout={issuePendingJump}
      scrollEventThrottle={32}
      onViewableItemsChanged={onViewableItemsChanged}
      viewabilityConfig={viewabilityConfig.current}
    />
  );
});

function upperBound(sorted: number[], v: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export const AgendaView = memo(AgendaViewImpl);

const styles = StyleSheet.create({
  dayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    height: HEADER_HEIGHT,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    gap: 12,
  },
  dayBadge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayNum: { fontSize: 16, fontWeight: '700' },
  dayName: { fontSize: 11, fontWeight: '600', letterSpacing: 0.5 },
  todayLabel: { fontSize: 10, fontWeight: '500', marginTop: 1 },
  noEvents: { fontSize: 13, marginLeft: 4, fontStyle: 'italic' },
  eventRow: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginVertical: 3,
    borderRadius: 10,
    overflow: 'hidden',
    height: EVENT_ROW_HEIGHT - 6,
  },
  eventRowPending: {
    borderStyle: 'dotted',
    borderWidth: 2,
    borderColor: 'rgba(0,0,0,0.15)',
    opacity: 0.85,
  },
  pendingIcon: {
    position: 'absolute',
    top: 6,
    right: 6,
    zIndex: 1,
  },
  colorBar: { width: 4 },
  taskCheckbox: { justifyContent: 'center', paddingHorizontal: 8 },
  eventContent: { flex: 1, padding: 10, justifyContent: 'center' },
  eventContentCancelled: { opacity: 0.5 },
  eventContentDone: { opacity: 0.55 },
  eventTitle: { fontSize: 14, fontWeight: '600', marginBottom: 3 },
  eventTitleCancelled: { textDecorationLine: 'line-through' },
  eventTitleTentative: { fontStyle: 'italic' },
  doneText: { textDecorationLine: 'line-through' },
  eventMeta: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  eventTime: { fontSize: 12, fontWeight: '500' },
  eventDuration: { fontSize: 11 },
  eventLocation: { fontSize: 11, flex: 1 },
});
