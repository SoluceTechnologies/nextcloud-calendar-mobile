import { render } from '@testing-library/react-native';
import type { AgendaSnapshot, AgendaTimelineEntry } from '@/features/widget/core/types';

jest.mock('react-native-android-widget', () => ({
  registerWidgetTaskHandler: jest.fn(),
  requestWidgetUpdate: jest.fn(),
  FlexWidget: 'FlexWidget',
  ListWidget: 'ListWidget',
  TextWidget: 'TextWidget',
}));

jest.mock('@/features/widget/storage/widgetStore', () => ({
  cacheMonthWidgetSnapshot: jest.fn(),
  readAgendaSnapshot: jest.fn((): AgendaSnapshot | null => null),
  readCachedMonthWidgetSnapshot: jest.fn(() => null),
  writeAgendaTimeline: jest.fn(),
  readMonthWidgetSnapshot: jest.fn(() => null),
  writeMonthWidgetSnapshot: jest.fn(),
  readMonthSelection: jest.fn(() => null),
  writeMonthSelection: jest.fn(),
}));

const mockBuildFreshTimeline = jest.fn();
const mockBuildMonthWidgetSnapshot = jest.fn();

jest.mock('@/features/widget/core/buildTimeline', () => ({
  buildFreshTimeline: (...args: unknown[]) => mockBuildFreshTimeline(...args),
  AGENDA_DAYS: 7,
}));

jest.mock('@/features/widget/core/monthSnapshot', () => ({
  buildMonthWidgetSnapshot: (...args: unknown[]) => mockBuildMonthWidgetSnapshot(...args),
}));

function makeSnapshot(dayNumber: string): AgendaSnapshot {
  return {
    generatedAtIso: '2026-08-26T09:00:00.000Z',
    timeZone: 'Europe/Berlin',
    scheme: 'light',
    dayLabel: 'WED',
    dayNumber,
    relativeLabel: 'Wednesday, 26 August',
    events: [],
    sections: [],
  };
}

function makeTimeline(dayNumber: string): AgendaTimelineEntry[] {
  return [{ atIso: '2026-08-26T09:00:00.000Z', snapshot: makeSnapshot(dayNumber) }];
}

function handlerProps(action: 'WIDGET_ADDED' | 'WIDGET_UPDATE' | 'WIDGET_CLICK') {
  const renderWidget = jest.fn();
  return {
    widgetInfo: { widgetName: 'CalendarSmallWidget', widgetId: 1, height: 110, width: 110, screenInfo: { screenHeightDp: 800, screenWidthDp: 400, density: 2, densityDpi: 320 } },
    widgetAction: action,
    renderWidget,
  };
}

describe('widgetTaskHandler (android)', () => {
  beforeEach(() => {
    jest.resetModules();
    mockBuildFreshTimeline.mockReset();
    mockBuildMonthWidgetSnapshot.mockReset();
    mockBuildMonthWidgetSnapshot.mockResolvedValue(null);
    const store = require('@/features/widget/storage/widgetStore');
    store.readAgendaSnapshot.mockReset();
    store.readCachedMonthWidgetSnapshot.mockReset();
    store.readCachedMonthWidgetSnapshot.mockReturnValue(null);
    store.writeAgendaTimeline.mockReset();
    store.readMonthWidgetSnapshot.mockReset();
    store.writeMonthWidgetSnapshot.mockReset();
  });

  it('refreshes from the local DB on WIDGET_UPDATE and renders the fresh snapshot', async () => {
    const store = require('@/features/widget/storage/widgetStore');
    store.readAgendaSnapshot.mockReturnValue(makeSnapshot('25'));
    mockBuildFreshTimeline.mockResolvedValue(makeTimeline('26'));

    const { widgetTaskHandler } = require('@/features/widget/surfaces/homeWidget/homeWidget.android');
    const props = handlerProps('WIDGET_UPDATE');
    await widgetTaskHandler(props);

    expect(mockBuildFreshTimeline).toHaveBeenCalledTimes(1);
    expect(store.writeAgendaTimeline).toHaveBeenCalledWith(makeTimeline('26'));
    // First render uses the cached snapshot, second uses the fresh one.
    expect(props.renderWidget).toHaveBeenCalledTimes(2);
  });

  it('does not refresh from the DB on WIDGET_CLICK', async () => {
    const store = require('@/features/widget/storage/widgetStore');
    store.readAgendaSnapshot.mockReturnValue(makeSnapshot('25'));

    const { widgetTaskHandler } = require('@/features/widget/surfaces/homeWidget/homeWidget.android');
    const props = handlerProps('WIDGET_CLICK');
    await widgetTaskHandler(props);

    expect(mockBuildFreshTimeline).not.toHaveBeenCalled();
    expect(store.writeAgendaTimeline).not.toHaveBeenCalled();
    expect(props.renderWidget).toHaveBeenCalledTimes(1);
  });

  it('falls back to the cached snapshot when buildFreshTimeline returns null', async () => {
    const store = require('@/features/widget/storage/widgetStore');
    store.readAgendaSnapshot.mockReturnValue(makeSnapshot('25'));
    mockBuildFreshTimeline.mockResolvedValue(null);

    const { widgetTaskHandler } = require('@/features/widget/surfaces/homeWidget/homeWidget.android');
    const props = handlerProps('WIDGET_UPDATE');
    await widgetTaskHandler(props);

    expect(mockBuildFreshTimeline).toHaveBeenCalledTimes(1);
    expect(store.writeAgendaTimeline).not.toHaveBeenCalled();
    expect(props.renderWidget).toHaveBeenCalledTimes(1);
  });

  it('falls back to the cached snapshot when buildFreshTimeline throws', async () => {
    const store = require('@/features/widget/storage/widgetStore');
    store.readAgendaSnapshot.mockReturnValue(makeSnapshot('25'));
    mockBuildFreshTimeline.mockRejectedValue(new Error('DB locked'));

    const { widgetTaskHandler } = require('@/features/widget/surfaces/homeWidget/homeWidget.android');
    const props = handlerProps('WIDGET_UPDATE');
    await widgetTaskHandler(props);

    expect(props.renderWidget).toHaveBeenCalledTimes(1);
  });
});

describe('month widget navigation', () => {
  function monthClickProps(clickAction: 'MONTH_PREV' | 'MONTH_NEXT' | 'MONTH_TODAY', offset?: number) {
    const renderWidget = jest.fn();
    return {
      widgetInfo: { widgetName: 'CalendarMonthWidget', widgetId: 1, height: 220, width: 320, screenInfo: { screenHeightDp: 800, screenWidthDp: 400, density: 2, densityDpi: 320 } },
      widgetAction: 'WIDGET_CLICK' as const,
      clickAction,
      clickActionData: offset === undefined ? undefined : { offset },
      renderWidget,
    };
  }

  beforeEach(() => {
    jest.resetModules();
    mockBuildMonthWidgetSnapshot.mockReset();
    const store = require('@/features/widget/storage/widgetStore');
    store.readAgendaSnapshot.mockReset();
    store.readCachedMonthWidgetSnapshot.mockReset();
    store.readCachedMonthWidgetSnapshot.mockReturnValue(null);
    store.readMonthWidgetSnapshot.mockReset();
    store.writeMonthWidgetSnapshot.mockReset();
  });

  it('rebuilds and persists the month snapshot on MONTH_PREV', async () => {
    const store = require('@/features/widget/storage/widgetStore');
    mockBuildMonthWidgetSnapshot.mockResolvedValue({ monthLabel: 'September 2026', monthOffset: -1, scheme: 'light', days: [] });
    const { widgetTaskHandler } = require('@/features/widget/surfaces/homeWidget/homeWidget.android');
    const props = monthClickProps('MONTH_PREV', -1);
    await widgetTaskHandler(props);

    expect(mockBuildMonthWidgetSnapshot).toHaveBeenCalledWith(expect.any(Date), -1);
    expect(store.writeMonthWidgetSnapshot).toHaveBeenCalledTimes(1);
    expect(props.renderWidget).toHaveBeenCalledTimes(1);
  });

  it('renders a cached adjacent month without rebuilding it', async () => {
    const store = require('@/features/widget/storage/widgetStore');
    const cached = { monthLabel: 'September 2026', monthOffset: -1, scheme: 'light', days: [] };
    store.readCachedMonthWidgetSnapshot.mockReturnValue(cached);
    const { widgetTaskHandler } = require('@/features/widget/surfaces/homeWidget/homeWidget.android');
    const props = monthClickProps('MONTH_PREV', -1);
    await widgetTaskHandler(props);

    expect(store.readCachedMonthWidgetSnapshot).toHaveBeenCalledWith(-1);
    expect(mockBuildMonthWidgetSnapshot).toHaveBeenCalledTimes(2);
    expect(mockBuildMonthWidgetSnapshot).toHaveBeenCalledWith(expect.any(Date), -4);
    expect(mockBuildMonthWidgetSnapshot).toHaveBeenCalledWith(expect.any(Date), 2);
    expect(store.writeMonthWidgetSnapshot).toHaveBeenCalledWith(cached);
    expect(props.renderWidget).toHaveBeenCalledTimes(3);
  });

  it('defaults to offset 0 on MONTH_TODAY without clickActionData', async () => {
    const store = require('@/features/widget/storage/widgetStore');
    mockBuildMonthWidgetSnapshot.mockResolvedValue({ monthLabel: 'October 2026', monthOffset: 0, scheme: 'light', days: [] });
    const { widgetTaskHandler } = require('@/features/widget/surfaces/homeWidget/homeWidget.android');
    const props = monthClickProps('MONTH_TODAY');
    await widgetTaskHandler(props);

    expect(mockBuildMonthWidgetSnapshot).toHaveBeenCalledWith(expect.any(Date), 0);
    expect(store.writeMonthWidgetSnapshot).toHaveBeenCalledTimes(1);
    expect(props.renderWidget).toHaveBeenCalledTimes(1);
  });

  it('renders the cached month snapshot when the rebuild fails', async () => {
    const store = require('@/features/widget/storage/widgetStore');
    mockBuildMonthWidgetSnapshot.mockResolvedValue(null);
    const { widgetTaskHandler } = require('@/features/widget/surfaces/homeWidget/homeWidget.android');
    const props = monthClickProps('MONTH_NEXT', 1);
    await widgetTaskHandler(props);

    expect(store.writeMonthWidgetSnapshot).not.toHaveBeenCalled();
    expect(props.renderWidget).toHaveBeenCalledTimes(1);
  });
});

describe('month widget links', () => {
  it('uses path-form Expo Router links for controls and calendar days', () => {
    const {
      MONTH_WIDGET_LINKS,
      monthWidgetDayUri,
    } = require('@/features/widget/surfaces/homeWidget/homeWidget.android');

    expect(MONTH_WIDGET_LINKS).toEqual({
      calendar: 'nextcloud-calendar:///calendar',
      newEvent: 'nextcloud-calendar:///event/new',
    });
    expect(monthWidgetDayUri('2026-10-03'))
      .toBe('nextcloud-calendar:///calendar?date=2026-10-03');
  });
});

describe('scrollable agenda widgets', () => {
  const event = {
    uid: 'standup',
    title: 'Standup',
    startIso: '2026-08-26T09:00:00.000Z',
    endIso: '2026-08-26T09:15:00.000Z',
    allDay: false,
    color: '#0082C9',
    timeLabel: '09:00',
    deepLink: 'nextcloud-calendar://event/standup',
  };
  const snapshotWithEvent: AgendaSnapshot = {
    ...makeSnapshot('26'),
    events: [event],
    sections: [{ dayKey: '2026-08-26', dayLabel: 'WED', dayNumber: '26', weekdayLong: 'Wednesday', isToday: true, items: [event] }],
  };

  async function renderedListRows(widgetName: string) {
    const store = require('@/features/widget/storage/widgetStore');
    store.readAgendaSnapshot.mockReturnValue(snapshotWithEvent);
    const { widgetTaskHandler } = require('@/features/widget/surfaces/homeWidget/homeWidget.android');
    const props = { ...handlerProps('WIDGET_CLICK'), widgetInfo: { ...handlerProps('WIDGET_CLICK').widgetInfo, widgetName } };
    await widgetTaskHandler(props);
    const { UNSAFE_root } = render(props.renderWidget.mock.calls[0][0].light);
    const list = UNSAFE_root.find((node) => (node.type as unknown) === 'ListWidget');
    type RenderedNode = { type: unknown; props: Record<string, unknown>; children: RenderedNode[] };
    const firstHostNode = (node: RenderedNode): RenderedNode =>
      typeof node.type === 'string' ? node : firstHostNode(node.children[0]);
    return (list.children as RenderedNode[]).map(firstHostNode);
  }

  it.each(['CalendarLargeWidget', 'CalendarNextEventsWidget'])(
    'opens the tapped event from a %s row',
    async (widgetName) => {
      const rows = await renderedListRows(widgetName);
      const eventRows = rows.filter((row) => row.props.clickAction !== undefined);

      expect(eventRows).toHaveLength(1);
      expect(eventRows[0].props.clickAction).toBe('OPEN_URI');
      expect(eventRows[0].props.clickActionData).toEqual({ uri: event.deepLink });
    },
  );
});

describe('homeWidget.update month window rebuilds (android)', () => {
  beforeEach(() => {
    jest.resetModules();
    mockBuildMonthWidgetSnapshot.mockReset();
    mockBuildMonthWidgetSnapshot.mockImplementation((now: Date, offset: number) =>
      Promise.resolve({ monthOffset: offset, weeks: [] }),
    );
    const store = require('@/features/widget/storage/widgetStore');
    for (const key of Object.keys(store)) {
      if (typeof store[key].mockReset === 'function') store[key].mockReset();
    }
    store.readAgendaSnapshot.mockReturnValue(null);
    store.readMonthSelection.mockReturnValue(null);
    let storedMonthSnapshot: unknown = null;
    store.writeMonthWidgetSnapshot.mockImplementation((snap: unknown) => {
      storedMonthSnapshot = snap;
    });
    store.readMonthWidgetSnapshot.mockImplementation(() => storedMonthSnapshot);
  });

  function monthBuildCount() {
    return mockBuildMonthWidgetSnapshot.mock.calls.length;
  }

  it('builds the month window only once across repeated updates without invalidation', async () => {
    const { homeWidget, invalidateWidgetMonthWindow } = require('@/features/widget/surfaces/homeWidget/homeWidget.android');
    invalidateWidgetMonthWindow();

    await homeWidget.update(makeTimeline('26'));
    const firstBuilds = monthBuildCount();
    expect(firstBuilds).toBe(7);

    await homeWidget.update(makeTimeline('26'));
    expect(monthBuildCount()).toBe(firstBuilds);
  });

  it('rebuilds the month window after invalidateWidgetMonthWindow', async () => {
    const { homeWidget, invalidateWidgetMonthWindow } = require('@/features/widget/surfaces/homeWidget/homeWidget.android');
    invalidateWidgetMonthWindow();

    await homeWidget.update(makeTimeline('26'));
    const firstBuilds = monthBuildCount();

    invalidateWidgetMonthWindow();
    await homeWidget.update(makeTimeline('26'));
    expect(monthBuildCount()).toBe(firstBuilds + 7);
  });
});

describe('homeWidget.update redundant redraw skipping (android)', () => {
  beforeEach(() => {
    jest.resetModules();
    mockBuildMonthWidgetSnapshot.mockReset();
    mockBuildMonthWidgetSnapshot.mockImplementation((now: Date, offset: number) =>
      Promise.resolve({ monthOffset: offset, weeks: [] }),
    );
    const store = require('@/features/widget/storage/widgetStore');
    for (const key of Object.keys(store)) {
      if (typeof store[key].mockReset === 'function') store[key].mockReset();
    }
    store.readAgendaSnapshot.mockReturnValue(null);
    store.readMonthSelection.mockReturnValue(null);
    let storedMonthSnapshot: unknown = null;
    store.writeMonthWidgetSnapshot.mockImplementation((snap: unknown) => {
      storedMonthSnapshot = snap;
    });
    store.readMonthWidgetSnapshot.mockImplementation(() => storedMonthSnapshot);
    const lib = require('react-native-android-widget');
    lib.requestWidgetUpdate.mockClear();
  });

  function pushedUpdateCount() {
    return require('react-native-android-widget').requestWidgetUpdate.mock.calls.length;
  }

  it('does not push widget renders again when the visible content is unchanged', async () => {
    const { homeWidget, invalidateWidgetMonthWindow } = require('@/features/widget/surfaces/homeWidget/homeWidget.android');
    invalidateWidgetMonthWindow();

    await homeWidget.update(makeTimeline('26'));
    const firstPushes = pushedUpdateCount();
    expect(firstPushes).toBeGreaterThan(0);

    await homeWidget.update(makeTimeline('26'));
    expect(pushedUpdateCount()).toBe(firstPushes);
  });

  it('pushes widget renders again when the visible content changes', async () => {
    const { homeWidget, invalidateWidgetMonthWindow } = require('@/features/widget/surfaces/homeWidget/homeWidget.android');
    invalidateWidgetMonthWindow();

    await homeWidget.update(makeTimeline('26'));
    const firstPushes = pushedUpdateCount();

    await homeWidget.update(makeTimeline('27'));
    expect(pushedUpdateCount()).toBeGreaterThan(firstPushes);
  });
});
