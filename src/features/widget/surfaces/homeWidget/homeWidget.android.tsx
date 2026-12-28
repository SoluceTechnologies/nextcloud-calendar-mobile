import React from 'react';
import {
  registerWidgetTaskHandler,
  requestWidgetUpdate,
  type WidgetInfo,
  type WidgetTaskHandlerProps,
  FlexWidget,
  ListWidget,
  TextWidget,
} from 'react-native-android-widget';

import type { AgendaEventItem, AgendaSnapshot, AgendaTimelineEntry, MonthWidgetDay, MonthWidgetEvent, MonthWidgetSegment, MonthWidgetSnapshot, MonthWidgetWeek, WidgetSurface } from '../../core/types';
import { type AgendaGroup, agendaGroups, agendaHeader, agendaPalette, compactEvents, emptyLabel } from '../../core/agendaView';
import { onEventColor, withAlpha, widgetPalette, widgetRadius, widgetSpacing, widgetType } from '../../core/theme';
import {
  cacheMonthWidgetSnapshot,
  readAgendaSnapshot,
  readCachedMonthWidgetSnapshot,
  readMonthWidgetSnapshot,
  writeAgendaTimeline,
  writeMonthWidgetSnapshot,
  readMonthSelection,
} from '../../storage/widgetStore';
import { buildFreshTimeline } from '../../core/buildTimeline';
import { buildMonthWidgetSnapshot } from '../../core/monthSnapshot';
import { fitMonthWeeks } from '../../core/monthLanes';
import { database } from '@/database';
import { dayKey } from '@/features/calendar/utils/grid';
import { useAccountStore } from '@/stores/accountStore';
import { useCalendarStore } from '@/stores/calendarStore';
import { useSettingsStore } from '@/stores/settingsStore';
import i18n from '@/utils/i18n';

type Palette = ReturnType<typeof widgetPalette>;

const WIDGET_NAMES = [
  'CalendarSmallWidget',
  'CalendarMediumWidget',
  'CalendarLargeWidget',
  'CalendarNextEventsWidget',
  'CalendarMonthWidget',
] as const;
export const MONTH_WIDGET_LINKS = {
  calendar: 'nextcloud-calendar:///calendar',
  newEvent: 'nextcloud-calendar:///event/new',
} as const;

export function monthWidgetDayUri(date: string): string {
  return `${MONTH_WIDGET_LINKS.calendar}?date=${encodeURIComponent(date)}`;
}

function compactLimit(widgetName: string): number {
  return widgetName === 'CalendarSmallWidget' ? 2 : 3;
}

function localDate(dateIso: string): Date | null {
  const [y, m, d] = dateIso.split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d) : null;
}

function EventBlock({ event }: { event: AgendaEventItem }) {
  const done = !!event.taskCompleted;
  const fg = onEventColor(event.color);
  const ink = done ? withAlpha(fg, 0.55) : fg;
  return (
    <FlexWidget
      style={{
        width: 'match_parent',
        flexDirection: 'column',
        backgroundColor: done ? withAlpha(event.color, 0.55) : event.color as `#${string}`,
        borderRadius: widgetRadius.sm,
        padding: 10,
      }}
    >
      <TextWidget
        text={event.title}
        maxLines={1}
        style={{ fontSize: widgetType.body, fontWeight: '500', color: ink, ...(done ? { strikeThrough: true } : {}) }}
      />
      <TextWidget text={event.timeLabel} maxLines={1} style={{ fontSize: widgetType.time, color: ink, marginTop: 2 }} />
    </FlexWidget>
  );
}

function EventRow({ event }: { event: AgendaEventItem }) {
  return (
    <FlexWidget
      style={{ width: 'match_parent', flexDirection: 'column', paddingTop: widgetSpacing.sm }}
      clickAction="OPEN_URI"
      clickActionData={{ uri: event.deepLink }}
    >
      <EventBlock event={event} />
    </FlexWidget>
  );
}

function DayHeaderCell({ group, palette }: { group: AgendaGroup; palette: Palette }) {
  return (
    <FlexWidget style={{ width: 'match_parent', paddingTop: widgetSpacing.sm }}>
      <TextWidget
        text={group.header}
        maxLines={1}
        style={{ fontSize: widgetType.caption, fontWeight: '600', color: group.isToday ? palette.primary : palette.textSecondary }}
      />
    </FlexWidget>
  );
}

function EmptyState({ snapshot, palette }: { snapshot: AgendaSnapshot | null; palette: Palette }) {
  return <TextWidget text={emptyLabel(snapshot)} style={{ fontSize: widgetType.caption, color: palette.textTertiary }} />;
}

function LargeAndroidWidget({ snapshot }: { snapshot: AgendaSnapshot | null }) {
  const palette = agendaPalette(snapshot);
  const groups = agendaGroups(snapshot);

  const cells: React.ReactElement[] = [];
  for (const group of groups) {
    cells.push(<DayHeaderCell key={`h-${group.key}`} group={group} palette={palette} />);
    for (const event of group.items) {
      cells.push(<EventRow key={`${group.key}-${event.uid}-${event.startIso}`} event={event} />);
    }
  }

  return (
    <FlexWidget
      style={{
        height: 'match_parent',
        width: 'match_parent',
        backgroundColor: palette.background,
        borderRadius: widgetRadius.lg,
        padding: widgetSpacing.md,
        flexDirection: 'column',
      }}
      clickAction="OPEN_APP"
    >
      {cells.length === 0 ? (
        <EmptyState snapshot={snapshot} palette={palette} />
      ) : (
        <ListWidget style={{ height: 'match_parent', width: 'match_parent' }}>{cells}</ListWidget>
      )}
    </FlexWidget>
  );
}

function NextEventsRow({ group, event, firstOfDay, palette }: {
  group: AgendaGroup;
  event: AgendaEventItem;
  firstOfDay: boolean;
  palette: Palette;
}) {
  return (
    <FlexWidget
      style={{ width: 'match_parent', flexDirection: 'row', paddingTop: widgetSpacing.sm }}
      clickAction="OPEN_URI"
      clickActionData={{ uri: event.deepLink }}
    >
      <FlexWidget style={{ width: 40, alignItems: 'center', paddingTop: 10 }}>
        {firstOfDay && (
          <TextWidget
            text={group.dayLabel}
            maxLines={1}
            style={{ fontSize: widgetType.time, fontWeight: '600', color: group.isToday ? palette.primary : palette.textSecondary }}
          />
        )}
        {firstOfDay && (
          <TextWidget
            text={group.dayNumber}
            maxLines={1}
            style={{ fontSize: widgetType.title, fontWeight: '700', color: group.isToday ? palette.primary : palette.text }}
          />
        )}
      </FlexWidget>
      <FlexWidget style={{ flex: 1, paddingLeft: widgetSpacing.sm }}>
        <EventBlock event={event} />
      </FlexWidget>
    </FlexWidget>
  );
}

const NEXT_EVENTS_BUDGET = 15;

function NextEventsAndroidWidget({ snapshot }: { snapshot: AgendaSnapshot | null }) {
  const palette = agendaPalette(snapshot);
  const groups = agendaGroups(snapshot, NEXT_EVENTS_BUDGET);

  const cells: React.ReactElement[] = [];
  for (const group of groups) {
    for (const [index, event] of group.items.entries()) {
      cells.push(
        <NextEventsRow
          key={`${group.key}-${event.uid}-${event.startIso}`}
          group={group}
          event={event}
          firstOfDay={index === 0}
          palette={palette}
        />,
      );
    }
  }

  return (
    <FlexWidget
      style={{
        height: 'match_parent',
        width: 'match_parent',
        backgroundColor: palette.background,
        borderRadius: widgetRadius.lg,
        padding: widgetSpacing.md,
        flexDirection: 'column',
      }}
      clickAction="OPEN_APP"
    >
      {cells.length === 0 ? (
        <EmptyState snapshot={snapshot} palette={palette} />
      ) : (
        <ListWidget style={{ height: 'match_parent', width: 'match_parent' }}>{cells}</ListWidget>
      )}
    </FlexWidget>
  );
}

function CompactAndroidWidget({ snapshot, limit }: { snapshot: AgendaSnapshot | null; limit: number }) {
  const palette = agendaPalette(snapshot);
  const header = agendaHeader(snapshot);
  const events = compactEvents(snapshot, limit);

  return (
    <FlexWidget
      style={{
        height: 'match_parent',
        width: 'match_parent',
        backgroundColor: palette.background,
        borderRadius: widgetRadius.lg,
        padding: widgetSpacing.md,
        flexDirection: 'row',
      }}
      clickAction="OPEN_APP"
    >
      <FlexWidget style={{ width: 52, alignItems: 'center' }}>
        <TextWidget text={header.dayLabel} style={{ fontSize: widgetType.caption, fontWeight: '600', color: palette.primary }} />
        <TextWidget text={header.dayNumber} style={{ fontSize: widgetType.heading, fontWeight: '700', color: palette.text }} />
      </FlexWidget>

      <FlexWidget style={{ flex: 1, paddingLeft: widgetSpacing.sm }}>
        {events.length === 0 ? (
          <EmptyState snapshot={snapshot} palette={palette} />
        ) : (
          events.map((event) => <EventRow key={`${event.uid}-${event.startIso}`} event={event} />)
        )}
      </FlexWidget>
    </FlexWidget>
  );
}

const MONTH_HEADER_HEIGHT = 48;
const MONTH_WEEKDAY_ROW_HEIGHT = 20;
const MONTH_BOTTOM_PADDING = 4;
const MONTH_GRID_LINE_HEIGHT = 1;
const MONTH_DAY_NUMBER_ROW_HEIGHT = 24;
const MONTH_LANE_HEIGHT = 16;
const MONTH_WEEK_COUNT = 6;
const MONTH_UNKNOWN_HEIGHT_LANES = MONTH_WEEK_COUNT * 2;

export function monthLaneBudget(widgetHeight: number): number {
  if (!(widgetHeight > 0)) return MONTH_UNKNOWN_HEIGHT_LANES;
  const fixedHeight = MONTH_HEADER_HEIGHT
    + MONTH_WEEKDAY_ROW_HEIGHT
    + MONTH_BOTTOM_PADDING
    + MONTH_WEEK_COUNT * (MONTH_GRID_LINE_HEIGHT + MONTH_DAY_NUMBER_ROW_HEIGHT);
  return Math.max(0, Math.floor((widgetHeight - fixedHeight) / MONTH_LANE_HEIGHT));
}

function MonthHeaderButton({
  label,
  color,
  clickAction,
  clickActionData,
}: {
  label: string;
  color: `#${string}`;
  clickAction: string;
  clickActionData: Record<string, string | number>;
}) {
  return (
    <FlexWidget
      style={{ width: 44, height: 44, justifyContent: 'center', alignItems: 'center' }}
      clickAction={clickAction}
      clickActionData={clickActionData}
    >
      <TextWidget text={label} style={{ fontSize: 20, fontWeight: '600', color }} />
    </FlexWidget>
  );
}

function fallbackMonthWeeks(snapshot: MonthWidgetSnapshot): MonthWidgetWeek[] {
  return Array.from({ length: 6 }, (_, weekIndex) => {
    const weekDays = snapshot.days.slice(weekIndex * 7, weekIndex * 7 + 7);
    const segments: MonthWidgetSegment[] = [];
    const overflows: { column: number; count: number }[] = [];
    weekDays.forEach((day, column) => {
      const totalEvents = day.totalEvents ?? day.events.length;
      day.events.forEach((event: MonthWidgetEvent, lane) => {
        segments.push({
          uid: event.uid,
          startMs: lane,
          title: event.title,
          color: event.color,
          startColumn: column,
          endColumn: column,
          lane,
          continuesLeft: false,
          continuesRight: false,
        });
      });
      const hiddenCount = totalEvents - Math.min(totalEvents, day.events.length);
      if (hiddenCount > 0) overflows.push({ column, count: hiddenCount });
    });
    return { segments, overflows };
  });
}

function MonthSegmentBar({ segment, days }: { segment: MonthWidgetSegment; days: MonthWidgetDay[] }) {
  const startDay = days[segment.startColumn];
  return (
    <FlexWidget
      style={{
        flex: segment.endColumn - segment.startColumn + 1,
        width: 0,
        height: 14,
        backgroundColor: segment.color as `#${string}`,
        borderTopLeftRadius: segment.continuesLeft ? 0 : 3,
        borderBottomLeftRadius: segment.continuesLeft ? 0 : 3,
        borderTopRightRadius: segment.continuesRight ? 0 : 3,
        borderBottomRightRadius: segment.continuesRight ? 0 : 3,
        paddingHorizontal: 3,
        marginTop: 2,
        marginLeft: segment.continuesLeft ? 0 : 1,
        marginRight: segment.continuesRight ? 0 : 1,
        justifyContent: 'center',
      }}
      {...(startDay ? {
        clickAction: 'OPEN_URI',
        clickActionData: { uri: monthWidgetDayUri(startDay.dateIso) },
      } : {})}
    >
      <TextWidget
        text={segment.title}
        maxLines={1}
        truncate="END"
        style={{ fontSize: 10, fontWeight: '500', color: onEventColor(segment.color) }}
      />
    </FlexWidget>
  );
}

function MonthEmptyLaneCell({ day }: { day?: MonthWidgetDay }) {
  return (
    <FlexWidget
      style={{ flex: 1, width: 0, height: 14, marginTop: 2 }}
      {...(day ? {
        clickAction: 'OPEN_URI',
        clickActionData: { uri: monthWidgetDayUri(day.dateIso) },
      } : {})}
    />
  );
}

function MonthLaneRow({ segments, lane, days }: { segments: MonthWidgetSegment[]; lane: number; days: MonthWidgetDay[] }) {
  const laneSegments = segments
    .filter((segment) => segment.lane === lane)
    .sort((first, second) => first.startColumn - second.startColumn);
  if (laneSegments.length === 0) return null;

  const children: React.ReactElement[] = [];
  let column = 0;
  for (const segment of laneSegments) {
    while (column < segment.startColumn) {
      const day = days[column];
      children.push(<MonthEmptyLaneCell key={`empty-${lane}-${column}`} day={day} />);
      column++;
    }
    children.push(
      <MonthSegmentBar
        key={`${segment.uid}-${segment.startMs}-${segment.startColumn}`}
        segment={segment}
        days={days}
      />,
    );
    column = segment.endColumn + 1;
  }
  while (column < 7) {
    const day = days[column];
    children.push(<MonthEmptyLaneCell key={`empty-${lane}-${column}`} day={day} />);
    column++;
  }

  return (
    <FlexWidget style={{ width: 'match_parent', flexDirection: 'row' }}>
      {children}
    </FlexWidget>
  );
}

function MonthDayCell({ day, hiddenCount, palette }: { day: MonthWidgetDay; hiddenCount: number; palette: Palette }) {
  const numberColor = day.isToday ? palette.onPrimary : day.inMonth ? palette.text : palette.textTertiary;

  return (
    <FlexWidget
      style={{ flex: 1, width: 0, height: 'match_parent', padding: 2, flexDirection: 'column' }}
      clickAction="OPEN_URI"
      clickActionData={{ uri: monthWidgetDayUri(day.dateIso) }}
    >
      <FlexWidget style={{ width: 'match_parent', flexDirection: 'row', alignItems: 'center' }}>
        <FlexWidget
          style={{
            width: 20,
            height: 20,
            borderRadius: 10,
            backgroundColor: day.isToday ? palette.primary : '#00000000',
            justifyContent: 'center',
            alignItems: 'center',
          }}
        >
          <TextWidget
            text={day.dayNumber}
            style={{ fontSize: 12, fontWeight: day.isToday ? '700' : '500', color: numberColor }}
          />
        </FlexWidget>
        {hiddenCount > 0 && (
          <FlexWidget style={{ flex: 1, alignItems: 'flex-end', paddingRight: 2 }}>
            <TextWidget text={`+${hiddenCount}`} style={{ fontSize: 10, fontWeight: '600', color: palette.textSecondary }} />
          </FlexWidget>
        )}
      </FlexWidget>
    </FlexWidget>
  );
}

function MonthAndroidWidget({
  snapshot,
  height,
  isDark,
  cacheOnly = false,
}: {
  snapshot: MonthWidgetSnapshot | null;
  height: number;
  isDark?: boolean;
  cacheOnly?: boolean;
}) {
  const palette = widgetPalette(isDark ? 'dark' : 'light');
  const gridLine = palette.surface;

  if (!snapshot) {
    return (
      <FlexWidget
        style={{
          height: 'match_parent',
          width: 'match_parent',
          backgroundColor: palette.background,
          borderRadius: widgetRadius.lg,
          alignItems: 'center',
          justifyContent: 'center',
        }}
        clickAction="OPEN_URI"
        clickActionData={{ uri: MONTH_WIDGET_LINKS.calendar }}
      >
        <TextWidget text={i18n.t('tabs.calendar')} style={{ fontSize: widgetType.body, color: palette.textSecondary }} />
      </FlexWidget>
    );
  }

  const currentOffset = snapshot.monthOffset ?? 0;
  const snapshotWeeks = snapshot.weeks ?? fallbackMonthWeeks(snapshot);
  const weeks = Array.from(
    { length: MONTH_WEEK_COUNT },
    (_, week) => snapshotWeeks[week] ?? { segments: [], overflows: [] },
  );
  const fittedWeeks = fitMonthWeeks(weeks, monthLaneBudget(height));
  const weekdayFormatter = new Intl.DateTimeFormat(useSettingsStore.getState().language, { weekday: 'narrow' });
  const weekdayNames = snapshot.days.slice(0, 7).map((day) => {
    const date = localDate(day.dateIso);
    return { key: day.dateIso, name: date ? weekdayFormatter.format(date) : '' };
  });

  return (
    <FlexWidget
      accessibilityLabel={`__RNW_MONTH_${cacheOnly ? 'CACHE' : 'VISIBLE'}__:${snapshot.monthOffset}`}
      style={{
        height: 'match_parent',
        width: 'match_parent',
        flexDirection: 'column',
        backgroundColor: palette.background,
        borderRadius: widgetRadius.lg,
        paddingHorizontal: 4,
        paddingBottom: MONTH_BOTTOM_PADDING,
      }}
    >
      <FlexWidget style={{ width: 'match_parent', height: MONTH_HEADER_HEIGHT, flexDirection: 'row', alignItems: 'center' }}>
        <FlexWidget
          style={{ flex: 1, height: 44, justifyContent: 'center', paddingLeft: 10 }}
          clickAction="MONTH_TODAY"
          clickActionData={{ offset: 0 }}
        >
          <TextWidget
            text={snapshot.monthLabel}
            maxLines={1}
            style={{ fontSize: widgetType.title, fontWeight: '700', color: currentOffset === 0 ? palette.text : palette.primary }}
          />
        </FlexWidget>
        <MonthHeaderButton label="‹" color={palette.textSecondary} clickAction="MONTH_PREV" clickActionData={{ offset: currentOffset - 1 }} />
        <MonthHeaderButton label="›" color={palette.textSecondary} clickAction="MONTH_NEXT" clickActionData={{ offset: currentOffset + 1 }} />
        <MonthHeaderButton label="+" color={palette.primary} clickAction="OPEN_URI" clickActionData={{ uri: MONTH_WIDGET_LINKS.newEvent }} />
      </FlexWidget>

      <FlexWidget style={{ width: 'match_parent', height: MONTH_WEEKDAY_ROW_HEIGHT, flexDirection: 'row', alignItems: 'center' }}>
        {weekdayNames.map((weekday) => (
          <FlexWidget key={weekday.key} style={{ flex: 1, width: 0, alignItems: 'center' }}>
            <TextWidget text={weekday.name} style={{ fontSize: 11, fontWeight: '600', color: palette.textTertiary }} />
          </FlexWidget>
        ))}
      </FlexWidget>

      {fittedWeeks.map(({ week: weekLayout, lanes: laneCount }, week) => {
        const lanes = [...new Set(weekLayout.segments.map((segment) => segment.lane))].sort((first, second) => first - second);
        const weekHeight = MONTH_GRID_LINE_HEIGHT + MONTH_DAY_NUMBER_ROW_HEIGHT + laneCount * MONTH_LANE_HEIGHT;
        return (
          <FlexWidget key={week} style={{ width: 'match_parent', flex: 1, height: weekHeight, flexDirection: 'column' }}>
            <FlexWidget style={{ width: 'match_parent', height: MONTH_GRID_LINE_HEIGHT, backgroundColor: gridLine }} />
            <FlexWidget style={{ width: 'match_parent', height: MONTH_DAY_NUMBER_ROW_HEIGHT, flexDirection: 'row' }}>
              {snapshot.days.slice(week * 7, week * 7 + 7).map((day, column) => (
                <MonthDayCell
                  key={day.dateIso}
                  day={day}
                  hiddenCount={weekLayout.overflows.find((overflow) => overflow.column === column)?.count ?? 0}
                  palette={palette}
                />
              ))}
            </FlexWidget>
            {lanes.map((lane) => (
              <MonthLaneRow key={lane} segments={weekLayout.segments} lane={lane} days={snapshot.days.slice(week * 7, week * 7 + 7)} />
            ))}
          </FlexWidget>
        );
      })}
    </FlexWidget>
  );
}

type RenderedWidgetInfo = Pick<WidgetInfo, 'widgetName' | 'height'>;

function AndroidWidget({
  widgetInfo,
  snapshot,
  monthSnapshot,
  isDark,
  cacheOnly,
}: {
  widgetInfo: RenderedWidgetInfo;
  snapshot: AgendaSnapshot | null;
  monthSnapshot: MonthWidgetSnapshot | null;
  isDark?: boolean;
  cacheOnly?: boolean;
}) {
  const { widgetName } = widgetInfo;
  if (widgetName === 'CalendarMonthWidget') {
    return <MonthAndroidWidget snapshot={monthSnapshot} height={widgetInfo.height} isDark={isDark} cacheOnly={cacheOnly} />;
  }
  if (widgetName === 'CalendarLargeWidget') {
    return <LargeAndroidWidget snapshot={snapshot} />;
  }
  if (widgetName === 'CalendarNextEventsWidget') {
    return <NextEventsAndroidWidget snapshot={snapshot} />;
  }
  return <CompactAndroidWidget snapshot={snapshot} limit={compactLimit(widgetName)} />;
}

function getWidgetRepresentation(
  widgetInfo: RenderedWidgetInfo,
  snapshot: AgendaSnapshot | null,
  monthSnapshot: MonthWidgetSnapshot | null,
  cacheOnly = false,
) {
  return {
    light: <AndroidWidget widgetInfo={widgetInfo} snapshot={snapshot} monthSnapshot={monthSnapshot} isDark={false} cacheOnly={cacheOnly} />,
    dark: <AndroidWidget widgetInfo={widgetInfo} snapshot={snapshot} monthSnapshot={monthSnapshot} isDark={true} cacheOnly={cacheOnly} />,
  };
}

const MONTH_NATIVE_CACHE_RADIUS = 3;

async function buildMonthCacheEdges(targetOffset: number): Promise<MonthWidgetSnapshot[]> {
  const snapshots = await Promise.all([
    buildMonthWidgetSnapshot(new Date(), targetOffset - MONTH_NATIVE_CACHE_RADIUS),
    buildMonthWidgetSnapshot(new Date(), targetOffset + MONTH_NATIVE_CACHE_RADIUS),
  ]);
  return snapshots.filter((snapshot): snapshot is MonthWidgetSnapshot => snapshot !== null);
}

export const widgetTaskHandler = async (props: WidgetTaskHandlerProps) => {
  const cachedSnapshot = readAgendaSnapshot();
  let cachedMonthSnapshot = readMonthWidgetSnapshot();

  if (props.widgetAction === 'WIDGET_CLICK') {
    if (
      props.clickAction === 'MONTH_PREV' ||
      props.clickAction === 'MONTH_NEXT' ||
      props.clickAction === 'MONTH_TODAY'
    ) {
      const targetOffset = typeof props.clickActionData?.offset === 'number'
        && Number.isFinite(props.clickActionData.offset)
        ? props.clickActionData.offset
        : 0;

      const cachedTarget = readCachedMonthWidgetSnapshot(targetOffset);
      if (cachedTarget) {
        writeMonthWidgetSnapshot(cachedTarget);
        props.renderWidget(
          getWidgetRepresentation(props.widgetInfo, cachedSnapshot, cachedTarget),
        );
        const edgeSnapshots = await buildMonthCacheEdges(targetOffset);
        for (const edgeSnapshot of edgeSnapshots) {
          cacheMonthWidgetSnapshot(edgeSnapshot);
          props.renderWidget(
            getWidgetRepresentation(
              props.widgetInfo,
              cachedSnapshot,
              edgeSnapshot,
              true,
            ),
          );
        }
        return;
      }

      const newMonthSnapshot = await buildMonthWidgetSnapshot(new Date(), targetOffset);
      if (newMonthSnapshot) {
        writeMonthWidgetSnapshot(newMonthSnapshot);
        props.renderWidget(
          getWidgetRepresentation(props.widgetInfo, cachedSnapshot, newMonthSnapshot),
        );
        return;
      }
    }
  }

  props.renderWidget(
    getWidgetRepresentation(props.widgetInfo, cachedSnapshot, cachedMonthSnapshot),
  );

  if (
    props.widgetAction === 'WIDGET_ADDED' ||
    props.widgetAction === 'WIDGET_UPDATE' ||
    props.widgetAction === 'WIDGET_RESIZED'
  ) {
    try {
      const currentOffset = cachedMonthSnapshot?.monthOffset ?? 0;
      const [timeline, monthSnapshot] = await Promise.all([
        buildFreshTimeline(),
        buildMonthWidgetSnapshot(new Date(), currentOffset),
      ]);
      if (timeline && timeline.length > 0) {
        writeAgendaTimeline(timeline);
        if (monthSnapshot) {
          writeMonthWidgetSnapshot(monthSnapshot);
        }
        props.renderWidget(
          getWidgetRepresentation(
            props.widgetInfo,
            timeline[0].snapshot,
            monthSnapshot ?? cachedMonthSnapshot,
          ),
        );
      } else if (monthSnapshot) {
        writeMonthWidgetSnapshot(monthSnapshot);
        props.renderWidget(
          getWidgetRepresentation(props.widgetInfo, cachedSnapshot, monthSnapshot),
        );
      }
      if (props.widgetInfo.widgetName === 'CalendarMonthWidget' && monthSnapshot) {
        const resolvedMonthOffset = monthSnapshot.monthOffset ?? currentOffset;
        const adjacentSnapshots = await Promise.all(
          Array.from(
            { length: MONTH_NATIVE_CACHE_RADIUS * 2 },
            (_, index) => {
              const relativeOffset = index < MONTH_NATIVE_CACHE_RADIUS
                ? index - MONTH_NATIVE_CACHE_RADIUS
                : index - MONTH_NATIVE_CACHE_RADIUS + 1;
              return buildMonthWidgetSnapshot(
                new Date(),
                resolvedMonthOffset + relativeOffset,
              );
            },
          ),
        );
        const agendaSnapshot = timeline?.[0]?.snapshot ?? cachedSnapshot;
        for (const adjacentSnapshot of adjacentSnapshots) {
          if (adjacentSnapshot) {
            cacheMonthWidgetSnapshot(adjacentSnapshot);
            props.renderWidget(
              getWidgetRepresentation(
                props.widgetInfo,
                agendaSnapshot,
                adjacentSnapshot,
                true,
              ),
            );
          }
        }
      }
    } catch (error) {
      if (__DEV__) console.warn('[widget] handler refresh failed', error);
    }
  }
};

let databaseVersion = 0;
let observingDatabase = false;
let lastMonthWindowKey: string | null = null;
let lastPushedAgenda: string | null = null;

function observeDatabase(): void {
  if (observingDatabase) return;
  observingDatabase = true;
  database.withChangesForTables(['events']).subscribe(() => {
    databaseVersion += 1;
  });
}

function monthWindowKey(monthOffset: number, now: Date): string {
  const { language, weekStartsOn } = useSettingsStore.getState();
  const { hiddenCalendarIds, widgetDisabledCalendarIds, showCompletedTasks } = useCalendarStore.getState();
  return JSON.stringify([
    databaseVersion,
    useAccountStore.getState().activeAccountId,
    monthOffset,
    dayKey(now),
    language,
    weekStartsOn,
    hiddenCalendarIds,
    widgetDisabledCalendarIds,
    showCompletedTasks,
  ]);
}

export const homeWidget: WidgetSurface<AgendaTimelineEntry[]> = {
  id: 'homeWidget',
  isSupported: () => true,
  update: async (entries) => {
    observeDatabase();
    const storedMonthSnapshot = readMonthWidgetSnapshot();
    const currentOffset = readMonthSelection() ?? storedMonthSnapshot?.monthOffset ?? 0;
    const now = new Date();
    const windowKey = monthWindowKey(currentOffset, now);
    const rebuildsMonths = windowKey !== lastMonthWindowKey || storedMonthSnapshot?.monthOffset !== currentOffset;
    const monthWindow = rebuildsMonths
      ? await Promise.all(
        Array.from(
          { length: MONTH_NATIVE_CACHE_RADIUS * 2 + 1 },
          (_, index) => buildMonthWidgetSnapshot(
            now,
            currentOffset + index - MONTH_NATIVE_CACHE_RADIUS,
          ),
        ),
      )
      : [];
    const monthSnapshot = rebuildsMonths ? monthWindow[MONTH_NATIVE_CACHE_RADIUS] : storedMonthSnapshot;
    if (rebuildsMonths) {
      for (const snapshotToCache of monthWindow) {
        cacheMonthWidgetSnapshot(snapshotToCache);
      }
      writeMonthWidgetSnapshot(monthSnapshot);
    }

    let snapshot = readAgendaSnapshot();
    if (entries.length > 0) {
      writeAgendaTimeline(entries);
      snapshot = entries[0].snapshot;
    }
    const agenda = JSON.stringify({ ...snapshot, generatedAtIso: undefined });
    if (!rebuildsMonths && agenda === lastPushedAgenda) return;

    for (const adjacentSnapshot of monthWindow) {
      if (adjacentSnapshot && adjacentSnapshot.monthOffset !== currentOffset) {
        await requestWidgetUpdate({
          widgetName: 'CalendarMonthWidget',
          renderWidget: (widgetInfo) => getWidgetRepresentation(
            widgetInfo,
            snapshot,
            adjacentSnapshot,
            true,
          ),
        });
      }
    }
    await Promise.all(
      WIDGET_NAMES.map((widgetName) =>
        requestWidgetUpdate({
          widgetName,
          renderWidget: (widgetInfo) => getWidgetRepresentation(widgetInfo, snapshot, monthSnapshot),
        }),
      ),
    );
    lastMonthWindowKey = windowKey;
    lastPushedAgenda = agenda;
  },
  clear: async () => {
    lastMonthWindowKey = null;
    lastPushedAgenda = null;
    writeAgendaTimeline([]);
    writeMonthWidgetSnapshot(null);
    await Promise.all(
      WIDGET_NAMES.map((widgetName) =>
        requestWidgetUpdate({
          widgetName,
          renderWidget: (widgetInfo) => getWidgetRepresentation(widgetInfo, null, null),
        }),
      ),
    );
  },
};

export { registerWidgetTaskHandler };
