import React from 'react';
import {
  registerWidgetTaskHandler,
  requestWidgetUpdate,
  type WidgetTaskHandlerProps,
  FlexWidget,
  ListWidget,
  TextWidget,
} from 'react-native-android-widget';

import type { AgendaEventItem, AgendaSnapshot, AgendaTimelineEntry, MonthWidgetDay, MonthWidgetEvent, MonthWidgetSnapshot, WidgetSurface } from '../../core/types';
import { type AgendaGroup, agendaGroups, agendaHeader, agendaPalette, compactEvents, emptyLabel } from '../../core/agendaView';
import { onEventColor, widgetPalette, widgetRadius, widgetSpacing, widgetType } from '../../core/theme';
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
  const fg = onEventColor(event.color);
  return (
    <FlexWidget
      style={{
        width: 'match_parent',
        flexDirection: 'column',
        backgroundColor: event.color as `#${string}`,
        borderRadius: widgetRadius.sm,
        padding: 10,
      }}
      clickAction="OPEN_URI"
      clickActionData={{ uri: event.deepLink }}
    >
      <TextWidget text={event.title} maxLines={1} style={{ fontSize: widgetType.body, fontWeight: '500', color: fg }} />
      <TextWidget text={event.timeLabel} maxLines={1} style={{ fontSize: widgetType.time, color: fg, marginTop: 2 }} />
    </FlexWidget>
  );
}

function EventRow({ event }: { event: AgendaEventItem }) {
  return (
    <FlexWidget style={{ width: 'match_parent', flexDirection: 'column', paddingTop: widgetSpacing.sm }}>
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
    <FlexWidget style={{ width: 'match_parent', flexDirection: 'row', paddingTop: widgetSpacing.sm }}>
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

const MONTH_CELL_CHIP_LIMIT = 2;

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

function MonthEventChip({ event }: { event: MonthWidgetEvent }) {
  return (
    <FlexWidget
      style={{
        width: 'match_parent',
        backgroundColor: event.color as `#${string}`,
        borderRadius: 3,
        paddingHorizontal: 3,
        marginTop: 2,
      }}
    >
      <TextWidget
        text={event.title}
        maxLines={1}
        truncate="END"
        style={{ fontSize: 10, fontWeight: '500', color: onEventColor(event.color) }}
      />
    </FlexWidget>
  );
}

function MonthDayCell({ day, palette }: { day: MonthWidgetDay; palette: Palette }) {
  const totalEvents = day.totalEvents ?? day.events.length;
  const visibleEvents = day.events.slice(0, totalEvents > MONTH_CELL_CHIP_LIMIT + 1 ? MONTH_CELL_CHIP_LIMIT : MONTH_CELL_CHIP_LIMIT + 1);
  const hiddenCount = totalEvents - visibleEvents.length;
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
      {visibleEvents.map((event) => (
        <MonthEventChip key={event.uid} event={event} />
      ))}
    </FlexWidget>
  );
}

function MonthAndroidWidget({
  snapshot,
  isDark,
  cacheOnly = false,
}: {
  snapshot: MonthWidgetSnapshot | null;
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
        paddingBottom: 4,
      }}
    >
      <FlexWidget style={{ width: 'match_parent', height: 48, flexDirection: 'row', alignItems: 'center' }}>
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

      <FlexWidget style={{ width: 'match_parent', height: 20, flexDirection: 'row', alignItems: 'center' }}>
        {weekdayNames.map((weekday) => (
          <FlexWidget key={weekday.key} style={{ flex: 1, width: 0, alignItems: 'center' }}>
            <TextWidget text={weekday.name} style={{ fontSize: 11, fontWeight: '600', color: palette.textTertiary }} />
          </FlexWidget>
        ))}
      </FlexWidget>

      {Array.from({ length: 6 }, (_, week) => (
        <FlexWidget key={week} style={{ width: 'match_parent', flex: 1, height: 0, flexDirection: 'column' }}>
          <FlexWidget style={{ width: 'match_parent', height: 1, backgroundColor: gridLine }} />
          <FlexWidget style={{ width: 'match_parent', flex: 1, height: 0, flexDirection: 'row' }}>
            {snapshot.days.slice(week * 7, week * 7 + 7).map((day) => (
              <MonthDayCell key={day.dateIso} day={day} palette={palette} />
            ))}
          </FlexWidget>
        </FlexWidget>
      ))}
    </FlexWidget>
  );
}

function AndroidWidget({
  widgetName,
  snapshot,
  monthSnapshot,
  isDark,
  cacheOnly,
}: {
  widgetName: string;
  snapshot: AgendaSnapshot | null;
  monthSnapshot: MonthWidgetSnapshot | null;
  isDark?: boolean;
  cacheOnly?: boolean;
}) {
  if (widgetName === 'CalendarMonthWidget') {
    return <MonthAndroidWidget snapshot={monthSnapshot} isDark={isDark} cacheOnly={cacheOnly} />;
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
  widgetName: string,
  snapshot: AgendaSnapshot | null,
  monthSnapshot: MonthWidgetSnapshot | null,
  cacheOnly = false,
) {
  return {
    light: <AndroidWidget widgetName={widgetName} snapshot={snapshot} monthSnapshot={monthSnapshot} isDark={false} cacheOnly={cacheOnly} />,
    dark: <AndroidWidget widgetName={widgetName} snapshot={snapshot} monthSnapshot={monthSnapshot} isDark={true} cacheOnly={cacheOnly} />,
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
          getWidgetRepresentation(props.widgetInfo.widgetName, cachedSnapshot, cachedTarget),
        );
        const edgeSnapshots = await buildMonthCacheEdges(targetOffset);
        for (const edgeSnapshot of edgeSnapshots) {
          cacheMonthWidgetSnapshot(edgeSnapshot);
          props.renderWidget(
            getWidgetRepresentation(
              props.widgetInfo.widgetName,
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
          getWidgetRepresentation(props.widgetInfo.widgetName, cachedSnapshot, newMonthSnapshot),
        );
        return;
      }
    }
  }

  props.renderWidget(
    getWidgetRepresentation(props.widgetInfo.widgetName, cachedSnapshot, cachedMonthSnapshot),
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
            props.widgetInfo.widgetName,
            timeline[0].snapshot,
            monthSnapshot ?? cachedMonthSnapshot,
          ),
        );
      } else if (monthSnapshot) {
        writeMonthWidgetSnapshot(monthSnapshot);
        props.renderWidget(
          getWidgetRepresentation(props.widgetInfo.widgetName, cachedSnapshot, monthSnapshot),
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
                props.widgetInfo.widgetName,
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

export const homeWidget: WidgetSurface<AgendaTimelineEntry[]> = {
  id: 'homeWidget',
  isSupported: () => true,
  update: async (entries) => {
    const currentOffset = readMonthSelection() ?? readMonthWidgetSnapshot()?.monthOffset ?? 0;
    const now = new Date();
    const monthWindow = await Promise.all(
      Array.from(
        { length: MONTH_NATIVE_CACHE_RADIUS * 2 + 1 },
        (_, index) => buildMonthWidgetSnapshot(
          now,
          currentOffset + index - MONTH_NATIVE_CACHE_RADIUS,
        ),
      ),
    );
    const monthSnapshot = monthWindow[MONTH_NATIVE_CACHE_RADIUS];
    for (const snapshotToCache of monthWindow) {
      cacheMonthWidgetSnapshot(snapshotToCache);
    }
    writeMonthWidgetSnapshot(monthSnapshot);

    let snapshot = readAgendaSnapshot();
    if (entries.length > 0) {
      writeAgendaTimeline(entries);
      snapshot = entries[0].snapshot;
    }
    for (const adjacentSnapshot of monthWindow) {
      if (adjacentSnapshot && adjacentSnapshot.monthOffset !== currentOffset) {
        await requestWidgetUpdate({
          widgetName: 'CalendarMonthWidget',
          renderWidget: () => getWidgetRepresentation(
            'CalendarMonthWidget',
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
          renderWidget: () => getWidgetRepresentation(widgetName, snapshot, monthSnapshot),
        }),
      ),
    );
  },
  clear: async () => {
    writeAgendaTimeline([]);
    writeMonthWidgetSnapshot(null);
    await Promise.all(
      WIDGET_NAMES.map((widgetName) =>
        requestWidgetUpdate({
          widgetName,
          renderWidget: () => getWidgetRepresentation(widgetName, null, null),
        }),
      ),
    );
  },
};

export { registerWidgetTaskHandler };
