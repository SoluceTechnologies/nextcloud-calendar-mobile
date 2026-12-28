import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import { useAccountStore } from '@/stores/accountStore';
import { useCalendarStore } from '@/stores/calendarStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { ViewContainer, Spinner } from '@/ui/components';
import { CalendarDrawer } from '@/features/calendar/components/CalendarDrawer';
import { OfflineBanner } from '@/features/calendar/components/OfflineBanner';
import { AuthLostBanner } from '@/features/calendar/components/AuthLostBanner';
import { MonthDayView } from '@/features/calendar/components/MonthDayView';
import { AgendaView } from '@/features/calendar/components/AgendaView';
import { createNavigationGuard } from '@/utils/navigationGuard';
import type { CalendarEvent, RecurrenceEditScope } from '@/types';
import { useCalendarNavigation } from '@/features/calendar/hooks/useCalendarNavigation';
import { useCalendarData } from '@/features/calendar/hooks/useCalendarData';
import { useCalendarDrawer } from '@/features/calendar/hooks/useCalendarDrawer';
import { useZoom } from '@/features/calendar/hooks/useZoom';
import { useMonthReturn } from '@/features/calendar/hooks/useMonthReturn';
import { CalendarTopBar } from '@/features/calendar/components/CalendarTopBar';
import { TimeGridView } from '@/features/calendar/components/TimeGridView';
import { ViewLayer } from '@/features/calendar/components/ViewLayer';
import { CalendarFab } from '@/features/calendar/components/CalendarFab';
import { CalendarLoadingOverlay } from '@/features/calendar/components/CalendarLoadingOverlay';
import { toGridEvents, type GridEvent } from '@/features/calendar/utils/toGridEvents';
import {
  AGENDA_INITIAL_FUTURE_DAYS, AGENDA_INITIAL_PAST_DAYS, agendaRangeFromToday, type AgendaRange,
} from '@/features/calendar/utils/agendaSections';
import { eventToInput } from '@/features/calendar/utils/eventToInput';
import { decideMoveEventScope } from '@/features/calendar/utils/moveEventScope';
import { isCalMode, type CalMode } from '@/features/calendar/constants';
import { pageShowsDay } from '@/features/calendar/utils/grid';
import { CalendarUnavailable } from '@/features/calendar/components/CalendarUnavailable';
import { useUpdateEvent } from '@/features/event/hooks/useMutateEvent';
import { nextHalfHour } from '@/features/event/utils/defaultStart';
import { askRecurrenceScope } from '@/features/event/recurrenceScope';

dayjs.extend(isoWeek);

export default function CalendarScreen() {
  const router = useRouter();
  const { date: dateParam } = useLocalSearchParams<{ date?: string }>();
  const { t } = useTranslation();

  const calendarApp = useAccountStore((s) => s.capabilities.calendarApp);
  const weekStartsOn = useSettingsStore((s) => s.weekStartsOn);
  const language = useSettingsStore((s) => s.language);
  const monthViewStyle = useSettingsStore((state) => state.monthViewStyle);
  const hiddenCalendarIds = useCalendarStore((s) => s.hiddenCalendarIds);
  const toggleCalendarVisibility = useCalendarStore((s) => s.toggleCalendarVisibility);
  const notifDisabledCalendarIds = useCalendarStore((s) => s.notifDisabledCalendarIds);
  const toggleCalendarNotifications = useCalendarStore((s) => s.toggleCalendarNotifications);
  const nav = useCalendarNavigation();
  const { viewMode, date, fetchDate, agendaVisibleDate } = nav;
  const [agendaRange, setAgendaRange] = useState(
    () => agendaRangeFromToday(AGENDA_INITIAL_PAST_DAYS, AGENDA_INITIAL_FUTURE_DAYS),
  );
  const updateAgendaRange = useCallback((next: AgendaRange) => {
    setAgendaRange((current) => (
      current.start.getTime() === next.start.getTime() && current.end.getTime() === next.end.getTime()
        ? current
        : next
    ));
  }, []);
  const { openDay } = useMonthReturn(viewMode, nav.switchMode);
  const setViewMode = useCalendarStore((s) => s.setViewMode);

  const applySelectedDate = useCallback((dateStr: string) => {
    const raw = dateStr.split('T')[0];
    const parts = raw.split('-').map(Number);
    if (parts.length === 3 && !parts.some(Number.isNaN)) {
      const targetDate = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
      nav.setDate(targetDate);
      setViewMode('month');
    }
  }, [nav.setDate, setViewMode]);

  useEffect(() => {
    if (dateParam && !Array.isArray(dateParam)) {
      applySelectedDate(dateParam);
    }
  }, [dateParam, applySelectedDate]);

  const deferredViewMode = useDeferredValue(viewMode);
  const deferredDate = useDeferredValue(date);
  const deferredAnchorDate = useDeferredValue(nav.anchorDate);
  const deferredWeekStartsOn = useDeferredValue(weekStartsOn);
  const deferredIsCalendarMode = isCalMode(deferredViewMode);
  const lastCalModeRef = useRef<CalMode>('week');
  if (isCalMode(deferredViewMode)) lastCalModeRef.current = deferredViewMode;
  const calMode: CalMode = lastCalModeRef.current;

  const { hourRowHeight, cellHeight, commitZoom } = useZoom();
  const {
    activeAccount, calendars, allEvents, agendaEvents, showFullOverlay, showSmallLoader,
  } = useCalendarData(fetchDate, viewMode === 'schedule' ? agendaRange : null);
  const insets = useSafeAreaInsets();
  const drawer = useCalendarDrawer();

  const calendarEvents = useMemo(() => toGridEvents(allEvents), [allEvents]);

  const allDayEvents = useMemo(() => allEvents.filter((e) => e.allDay), [allEvents]);
  const nowHour = useMemo(() => Math.max(0, new Date().getHours() - 1), []);

  const navGuard = useRef(createNavigationGuard()).current;

  const handlePressEventFromMonth = useCallback(
    ({ uid, calendarId }: CalendarEvent) => {
      navGuard(() => router.push({ pathname: '/event/[uid]', params: { uid, calendar: calendarId } }));
    },
    [router, navGuard]
  );
  const handlePressGridEvent = useCallback(
    (event: { _event: CalendarEvent }) => handlePressEventFromMonth(event._event),
    [handlePressEventFromMonth]
  );
  const handlePressCell = useCallback(
    (d: Date) => { navGuard(() => router.push({ pathname: '/event/new', params: { date: d.toISOString() } })); },
    [router, navGuard]
  );

  const updateMutation = useUpdateEvent(activeAccount!, calendars);
  const { mutateAsync } = updateMutation;

  const recurrenceScopeStrings = useMemo(
    () => ({
      message: t('event.recurrenceScopeMessage'),
      thisOnly: t('event.scopeThisOnly'),
      thisAndFollowing: t('event.scopeThisAndFollowingBtn'),
      all: t('event.scopeAllEvents'),
      cancel: t('common.cancel'),
    }),
    [t]
  );

  const handleMoveEvent = useCallback(
    (gridEvent: GridEvent, nextStart: Date, nextEnd: Date) => {
      if (!activeAccount) return;
      const event = gridEvent._event;
      const apply = (scope: RecurrenceEditScope) => {
        void mutateAsync({
          event,
          input: { ...eventToInput(event, activeAccount), dtstart: nextStart, dtend: nextEnd },
          scope,
          datesOnly: true,
        });
      };
      const decision = decideMoveEventScope(event);
      if (decision.kind === 'prompt') {
        askRecurrenceScope(t('event.editEvent'), recurrenceScopeStrings, apply);
        return;
      }
      apply(decision.scope);
    },
    [activeAccount, mutateAsync, t, recurrenceScopeStrings]
  );

  const isToday = viewMode === 'schedule'
    ? dayjs(agendaVisibleDate).isSame(dayjs(), 'day')
    : isCalMode(viewMode)
      ? pageShowsDay(date, new Date(), viewMode, deferredWeekStartsOn)
      : dayjs(date).isSame(dayjs(), 'day');

  const headerTitle = useMemo(() => {
    const d = dayjs(viewMode === 'schedule' ? agendaVisibleDate : date);
    const monthYear = d.locale(language).format('MMMM YYYY');
    if (viewMode === 'week' || viewMode === 'workweek' || viewMode === '3days' || viewMode === 'day') {
      return `${monthYear}  ·  ${t('calendar.weekAbbr')}${d.isoWeek()}`;
    }
    return monthYear;
  }, [date, agendaVisibleDate, viewMode, language, t]);

  const handleMonthPageChange = useCallback(
    (firstOfMonth: Date) => {
      if (useCalendarStore.getState().viewMode === 'month') {
        nav.onPageChange(firstOfMonth);
      }
    },
    [nav.onPageChange]
  );

  const handleGridPageChange = useCallback(
    (focusDate: Date) => {
      if (isCalMode(useCalendarStore.getState().viewMode)) {
        nav.onPageChange(focusDate);
      }
    },
    [nav.onPageChange]
  );

  if (calendarApp === 'unconfigured') {
    return <CalendarUnavailable />;
  }

  return (
    <ViewContainer>
      <CalendarTopBar
        headerTitle={headerTitle}
        isToday={isToday}
        viewMode={viewMode}
        onOpenDrawer={drawer.openDrawer}
        onToday={nav.goToday}
        onSwitchMode={nav.switchMode}
      />

      <OfflineBanner />
      <AuthLostBanner />

      <View style={styles.viewArea}>
        <ViewLayer visible={deferredViewMode === 'month'}>
          <MonthDayView
            date={deferredDate}
            events={allEvents}
            weekStartsOn={deferredWeekStartsOn}
            jump={nav.jump}
            onSelectDate={nav.setDate}
            onMonthChange={handleMonthPageChange}
            onPressEvent={handlePressEventFromMonth}
            onPressCell={handlePressCell}
            variant={monthViewStyle}
            onOpenDay={openDay}
          />
        </ViewLayer>

        <ViewLayer visible={deferredViewMode === 'schedule'}>
          {deferredViewMode === 'schedule' && (
            <AgendaView
              ref={nav.agendaRef}
              events={agendaEvents}
              date={date}
              onPressEvent={handlePressEventFromMonth}
              onPressCell={handlePressCell}
              onVisibleDateChange={nav.setAgendaVisibleDate}
              onRangeChange={updateAgendaRange}
            />
          )}
        </ViewLayer>

        <ViewLayer visible={deferredIsCalendarMode}>
          <TimeGridView
            mode={calMode}
            anchorDate={deferredAnchorDate}
            activeDate={deferredDate}
            events={calendarEvents}
            allDayEvents={allDayEvents}
            hourRowHeight={hourRowHeight}
            cellHeight={cellHeight}
            weekStartsOn={deferredWeekStartsOn}
            active={deferredIsCalendarMode}
            jump={nav.jump}
            commitZoom={commitZoom}
            initialScrollHour={nowHour}
            onPageChange={handleGridPageChange}
            onPressSlot={handlePressCell}
            onPressEvent={handlePressGridEvent}
            onPressAllDayEvent={handlePressEventFromMonth}
            onMoveEvent={handleMoveEvent}
          />
        </ViewLayer>
      </View>

      {showFullOverlay && <CalendarLoadingOverlay label={t('calendar.loadingCalendar')} />}
      {showSmallLoader && <Spinner size="small" color="secondary" style={styles.smallLoader} />}

      <CalendarFab
        onPress={() => navGuard(() => {
          const shown = viewMode === 'schedule' ? agendaVisibleDate : date;
          const now = new Date();
          const start = nextHalfHour(new Date(
            shown.getFullYear(), shown.getMonth(), shown.getDate(), now.getHours(), now.getMinutes()
          ));
          router.push({ pathname: '/event/new', params: { date: start.toISOString() } });
        })}
      />

      <CalendarDrawer
        open={drawer.drawerOpen}
        drawerAnim={drawer.drawerAnim}
        overlayAnim={drawer.overlayAnim}
        drawerWidth={drawer.drawerWidth}
        insets={insets}
        activeAccount={activeAccount}
        calendars={calendars}
        hiddenCalendarIds={hiddenCalendarIds}
        notifDisabledCalendarIds={notifDisabledCalendarIds}
        toggleCalendarVisibility={toggleCalendarVisibility}
        toggleCalendarNotifications={toggleCalendarNotifications}
        onClose={drawer.closeDrawer}
        onNavigateSettings={() => {
          drawer.closeDrawer();
          router.push('/(tabs)/settings');
        }}
      />
    </ViewContainer>
  );
}

const styles = StyleSheet.create({
  viewArea: { flex: 1 },
  smallLoader: { position: 'absolute', bottom: 24, left: 16, zIndex: 5 },
});
