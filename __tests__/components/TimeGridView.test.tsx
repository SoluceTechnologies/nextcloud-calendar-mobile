import React from 'react';
import { StyleSheet } from 'react-native';
import { render as rtlRender } from '@testing-library/react-native';

import type { SharedValue } from 'react-native-reanimated';
import { ThemeWrapper } from '../helpers/theme';
import { TimeGridView } from '@/features/calendar/components/TimeGridView';
import { toGridEvents } from '@/features/calendar/utils/toGridEvents';
import { useSettingsStore } from '@/stores/settingsStore';
import {
  ALL_DAY_PAD,
  ALL_DAY_ROW_HEIGHT,
  DAY_HEADER_HEIGHT,
  dayKey,
  pageFocusDate,
} from '@/features/calendar/utils/grid';
import type { CalendarEvent } from '@/types';
import { NATIVE_TAB_BAR_WITH_FAB_CLEARANCE } from '@/utils/nativeTabs';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

const mockNativeTabsEnabled = jest.fn(() => false);
jest.mock('@/utils/nativeTabs', () => ({
  ...jest.requireActual('@/utils/nativeTabs'),
  nativeTabsEnabled: () => mockNativeTabsEnabled(),
}));

let mockCapturedPagerProps: any[] = [];
const mockSetPage = jest.fn();

jest.mock('react-native-infinite-pager', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: React.forwardRef((props: any, ref: any) => {
      mockCapturedPagerProps.push(props);
      React.useImperativeHandle(ref, () => ({ setPage: mockSetPage }));
      return props.renderPage ? props.renderPage({ index: 0 }) : null;
    }),
  };
});

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ThemeWrapper });

const anchor = new Date(2026, 7, 7);

const timed: CalendarEvent = {
  uid: 'e1', href: '/e1.ics', calendarId: 'c1', accountId: 'a1',
  summary: 'Standup',
  dtstart: new Date(2026, 7, 7, 9, 0), dtend: new Date(2026, 7, 7, 9, 30),
  allDay: false, color: '#0082c9', attendees: [], isRecurring: false,
};

const holiday: CalendarEvent = {
  ...timed,
  uid: 'e2', summary: 'Public holiday',
  dtstart: new Date(2026, 7, 7), dtend: new Date(2026, 7, 7), allDay: true,
};

function view(over: Partial<React.ComponentProps<typeof TimeGridView>> = {}) {
  const events = over.events ?? toGridEvents([timed]);
  return (
    <TimeGridView
      mode="week"
      anchorDate={anchor}
      activeDate={anchor}
      jump={{ nonce: 0, target: anchor }}
      events={events}
      allDayEvents={[]}
      hourRowHeight={60}
      cellHeight={{ value: 60 } as SharedValue<number>}
      weekStartsOn={1}
      active
      commitZoom={jest.fn()}
      initialScrollHour={8}
      onPageChange={jest.fn()}
      onPressSlot={jest.fn()}
      onPressEvent={jest.fn()}
      onPressAllDayEvent={jest.fn()}
      {...over}
    />
  );
}

describe('TimeGridView', () => {
  beforeEach(() => {
    mockCapturedPagerProps = [];
    mockSetPage.mockClear();
    mockNativeTabsEnabled.mockReturnValue(false);
  });

  // Regression: all views stay mounted, so a day selection in month view bumps
  // the shared jump. A hidden grid must ignore it — otherwise it animates and
  // writes its week-rounded focus date back over the selection (issue #278).
  it('ignores jumps while inactive but honors them once active', () => {
    const jumpTarget = new Date(2026, 7, 21); // 2 weeks from the anchor
    const { rerender } = render(view({ active: false }));
    rerender(view({ active: false, jump: { nonce: 1, target: jumpTarget } }));
    expect(mockSetPage).not.toHaveBeenCalled();

    rerender(view({ active: true, jump: { nonce: 2, target: jumpTarget } }));
    expect(mockSetPage).toHaveBeenCalled();
  });

  it('renders the 24 hour labels exactly once, outside the pager', () => {
    useSettingsStore.setState({ timeFormat: '24h' });
    const { getAllByText } = render(view());
    expect(getAllByText('09:00')).toHaveLength(1);
    expect(getAllByText('23:00')).toHaveLength(1);
  });

  it('renders seven day columns in week mode', () => {
    const { getAllByTestId } = render(view());
    expect(getAllByTestId('day-column-surface')).toHaveLength(7);
  });

  it('renders three day columns in 3days mode', () => {
    const { getAllByTestId } = render(view({ mode: '3days' }));
    expect(getAllByTestId('day-column-surface')).toHaveLength(3);
  });

  it('renders one day column in day mode', () => {
    const { getAllByTestId } = render(view({ mode: 'day' }));
    expect(getAllByTestId('day-column-surface')).toHaveLength(1);
  });

  it('places a timed event in the grid', () => {
    const { getByText } = render(view());
    expect(getByText('Standup')).toBeTruthy();
  });

  it('puts an all-day event in the header and not in the grid', () => {
    const { getByText } = render(
      view({
        events: toGridEvents([holiday]),
        allDayEvents: [holiday],
      })
    );
    expect(getByText('Public holiday')).toBeTruthy();
  });

  it('highlights today, and no day at all on a page without it', () => {
    const today = new Date();
    const todayKey = `day-highlight-${dayKey(today)}`;

    const onToday = render(view({ anchorDate: today, activeDate: today }));
    expect(onToday.getByTestId(todayKey)).toBeTruthy();

    const past = new Date(2020, 0, 8);
    const elsewhere = render(view({ anchorDate: past, activeDate: past }));
    expect(elsewhere.queryByTestId(todayKey)).toBeNull();
    expect(elsewhere.queryByTestId('day-highlight-2020-01-06')).toBeNull();
    expect(elsewhere.queryByTestId('day-highlight-2020-01-08')).toBeNull();
  });

  it('drops the stale page cache and shows the new dates after an anchorDate change', () => {
    const dayA = new Date(2026, 7, 7);
    const dayB = new Date(2026, 7, 21);
    const { getByText, queryByText, rerender } = render(
      view({ mode: 'day', anchorDate: dayA, activeDate: dayA })
    );
    expect(getByText('7')).toBeTruthy();

    rerender(view({ mode: 'day', anchorDate: dayB, activeDate: dayB }));

    expect(queryByText('7')).toBeNull();
    expect(getByText('21')).toBeTruthy();
  });

  it('sizes the header row for the visible page, not the anchor page', () => {
    const anchorDate = new Date(2026, 7, 7);
    const activeDate = new Date(2026, 7, 21);
    const allDay1: CalendarEvent = { ...holiday, uid: 'h1', dtstart: activeDate, dtend: activeDate };
    const allDay2: CalendarEvent = { ...holiday, uid: 'h2', dtstart: activeDate, dtend: activeDate };

    const { getByTestId } = render(
      view({ mode: 'week', weekStartsOn: 1, anchorDate, activeDate, allDayEvents: [allDay1, allDay2] })
    );

    const flat = StyleSheet.flatten(getByTestId('time-grid-header-row').props.style);
    expect(flat.height).toBe(DAY_HEADER_HEIGHT + 2 * ALL_DAY_ROW_HEIGHT + ALL_DAY_PAD);
  });

  it('wires the pager index through pageFocusDate to onPageChange', () => {
    const onPageChange = jest.fn();
    const anchorDate = new Date(2026, 7, 7);

    render(view({ mode: 'week', weekStartsOn: 1, anchorDate, activeDate: anchorDate, onPageChange }));

    const gridPagerProps = mockCapturedPagerProps.find((p) => typeof p.onPageChange === 'function');
    expect(gridPagerProps).toBeDefined();

    for (const index of [1, -1, 2, -2]) {
      gridPagerProps.onPageChange(index);
      expect(onPageChange).toHaveBeenLastCalledWith(pageFocusDate(anchorDate, index, 'week', 1));
    }
  });

  function gridBottomPadding(): number {
    const { UNSAFE_root } = render(view());
    const scrollView = UNSAFE_root.findAll((node) => node.props.contentContainerStyle?.paddingTop !== undefined)[0];
    return scrollView.props.contentContainerStyle.paddingBottom;
  }

  it('ends the grid at 24:00 when the tab bar sits below the content', () => {
    mockNativeTabsEnabled.mockReturnValue(false);
    expect(gridBottomPadding()).toBe(0);
  });

  it('keeps room for the floating Liquid Glass tab bar and FAB', () => {
    mockNativeTabsEnabled.mockReturnValue(true);
    expect(gridBottomPadding()).toBe(NATIVE_TAB_BAR_WITH_FAB_CLEARANCE);
  });

  it('fades the grid out under the floating Liquid Glass tab bar only', () => {
    mockNativeTabsEnabled.mockReturnValue(true);
    expect(render(view()).queryByTestId('grid-bottom-fade')).not.toBeNull();
    mockNativeTabsEnabled.mockReturnValue(false);
    expect(render(view()).queryByTestId('grid-bottom-fade')).toBeNull();
  });
});
