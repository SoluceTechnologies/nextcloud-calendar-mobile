import React from 'react';
import { render as rtlRender, fireEvent } from '@testing-library/react-native';
import { ThemeWrapper } from '../helpers/theme';
import dayjs from 'dayjs';

const render = (ui: React.ReactElement, opts?: Parameters<typeof rtlRender>[1]) =>
  rtlRender(ui, { wrapper: ThemeWrapper, ...opts });
import 'dayjs/locale/fr';
import { MonthDayView } from '@/features/calendar/components/MonthDayView';
import { buildMonthGrid, eventDayKeys } from '@/features/calendar/utils/monthLayout';
import type { CalendarEvent } from '../../src/types';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

const mockNativeTabsEnabled = jest.fn(() => false);
jest.mock('@/utils/nativeTabs', () => ({ nativeTabsEnabled: () => mockNativeTabsEnabled() }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 83, left: 0 }),
}));

let mockCapturedPagerProps: any[] = [];
let mockPagerMounts = 0;

// Render the pager's current page directly; the real pager pulls Reanimated
// hooks the jest mock does not provide.
jest.mock('react-native-infinite-pager', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: React.forwardRef((props: any, _ref: any) => {
      React.useEffect(() => { mockPagerMounts++; }, []);
      mockCapturedPagerProps.push(props);
      return props.renderPage ? props.renderPage({ index: 0 }) : null;
    }),
  };
});

const june10 = new Date(2026, 5, 10);
const june15 = new Date(2026, 5, 15);

const event: CalendarEvent = {
  uid: 'e1', href: '/e1.ics', calendarId: 'c1', accountId: 'a1',
  summary: 'Birthday Party',
  dtstart: new Date(2026, 5, 15, 10, 0), dtend: new Date(2026, 5, 15, 11, 0),
  allDay: false, color: '#0082c9', attendees: [], isRecurring: false,
};

function view(date: Date) {
  return (
    <MonthDayView
      date={date}
      events={[event]}
      weekStartsOn={0}
      jump={{ nonce: 0, target: date }}
      onSelectDate={jest.fn()}
      onMonthChange={jest.fn()}
      onPressEvent={jest.fn()}
      onPressCell={jest.fn()}
      variant="compact"
      onOpenDay={jest.fn()}
    />
  );
}

describe('buildMonthGrid', () => {
  afterEach(() => {
    dayjs.locale('en');
  });

  function expectColumnsMatchWeekdays(weekStartsOn: 0 | 1) {
    const grid = buildMonthGrid(2026, 5, weekStartsOn);
    for (const week of grid) {
      week.forEach((cell, col) => {
        if (cell === null) return;
        expect(cell.day()).toBe((weekStartsOn + col) % 7);
      });
    }
  }

  it('aligns dates with weekday columns when week starts on Sunday', () => {
    expectColumnsMatchWeekdays(0);
  });

  it('aligns dates with weekday columns when week starts on Monday', () => {
    expectColumnsMatchWeekdays(1);
  });

  it('stays aligned under a Monday-start locale (fr)', () => {
    dayjs.locale('fr');
    expectColumnsMatchWeekdays(0);
    expectColumnsMatchWeekdays(1);
  });

  it('places June 1, 2026 (a Monday) under the Monday column', () => {
    dayjs.locale('fr');
    const isJune1 = (d: dayjs.Dayjs | null) => d !== null && d.date() === 1 && d.month() === 5;
    for (const weekStartsOn of [0, 1] as const) {
      const grid = buildMonthGrid(2026, 5, weekStartsOn);
      const firstRow = grid.find((week) => week.some(isJune1))!;
      const col = firstRow.findIndex(isJune1);
      expect((weekStartsOn + col) % 7).toBe(1);
    }
  });
});

describe('eventDayKeys', () => {
  const make = (over: Partial<CalendarEvent>): CalendarEvent => ({
    uid: 'x', href: '/x.ics', calendarId: 'c1', accountId: 'a1', summary: 'x',
    dtstart: new Date(2026, 5, 15), dtend: new Date(2026, 5, 15),
    allDay: true, color: '#000', attendees: [], isRecurring: false, ...over,
  });

  it('returns one key for a single-day all-day event', () => {
    expect(eventDayKeys(make({ dtstart: new Date(2026, 5, 15), dtend: new Date(2026, 5, 15) })))
      .toEqual(['2026-06-15']);
  });

  it('returns every day across a multi-day all-day span (inclusive end)', () => {
    expect(eventDayKeys(make({ dtstart: new Date(2026, 5, 15), dtend: new Date(2026, 5, 17) })))
      .toEqual(['2026-06-15', '2026-06-16', '2026-06-17']);
  });

  it('spans across a month boundary', () => {
    expect(eventDayKeys(make({ dtstart: new Date(2026, 5, 30), dtend: new Date(2026, 6, 2) })))
      .toEqual(['2026-06-30', '2026-07-01', '2026-07-02']);
  });

  it('returns only the start day for a timed event inside one day', () => {
    expect(eventDayKeys(make({
      allDay: false, dtstart: new Date(2026, 5, 15, 9, 0), dtend: new Date(2026, 5, 15, 10, 0),
    }))).toEqual(['2026-06-15']);
  });

  it('spans a timed event that runs past midnight', () => {
    expect(eventDayKeys(make({
      allDay: false, dtstart: new Date(2026, 5, 15, 22, 0), dtend: new Date(2026, 5, 16, 9, 0),
    }))).toEqual(['2026-06-15', '2026-06-16']);
  });

  it('stops on the start day when a timed event ends exactly at midnight', () => {
    expect(eventDayKeys(make({
      allDay: false, dtstart: new Date(2026, 5, 15, 22, 0), dtend: new Date(2026, 5, 16, 0, 0),
    }))).toEqual(['2026-06-15']);
  });

  it('spans a timed event running over several nights', () => {
    expect(eventDayKeys(make({
      allDay: false, dtstart: new Date(2026, 5, 30, 20, 0), dtend: new Date(2026, 6, 2, 6, 0),
    }))).toEqual(['2026-06-30', '2026-07-01', '2026-07-02']);
  });
});

describe('MonthDayView', () => {
  it('derives the selected day from the date prop and follows prop changes', () => {
    const { getByText, queryByText, rerender } = render(view(june10));

    expect(getByText(dayjs(june10).format('dddd, LL'))).toBeTruthy();
    expect(queryByText('Birthday Party')).toBeNull();

    rerender(view(june15));

    expect(getByText(dayjs(june15).format('dddd, LL'))).toBeTruthy();
    expect(queryByText('Birthday Party')).toBeTruthy();
  });

  it('reports the first day of the paged-to month through onMonthChange', () => {
    mockCapturedPagerProps = [];
    const onMonthChange = jest.fn();
    render(
      <MonthDayView
        date={june10}
        events={[event]}
        weekStartsOn={0}
        jump={{ nonce: 0, target: june10 }}
        onSelectDate={jest.fn()}
        onMonthChange={onMonthChange}
        onPressEvent={jest.fn()}
        onPressCell={jest.fn()}
        variant="compact"
        onOpenDay={jest.fn()}
      />
    );

    const pager = mockCapturedPagerProps.find((p) => typeof p.onPageChange === 'function');

    // The pager echoes the current page (0) on mount; that is not a swipe and
    // must not report a month change (which would setState into the parent's
    // render and snap the selection to the 1st).
    pager.onPageChange(0);
    expect(onMonthChange).not.toHaveBeenCalled();

    pager.onPageChange(1);
    expect(onMonthChange).toHaveBeenCalledTimes(1);
    expect(dayjs(onMonthChange.mock.calls[0][0]).format('YYYY-MM-DD')).toBe('2026-07-01');

    pager.onPageChange(-2);
    expect(dayjs(onMonthChange.mock.calls[1][0]).format('YYYY-MM-DD')).toBe('2026-04-01');
  });
});

describe('MonthDayView multi-day all-day events', () => {
  const conference: CalendarEvent = {
    uid: 'e2', href: '/e2.ics', calendarId: 'c1', accountId: 'a1',
    summary: 'Conference',
    dtstart: new Date(2026, 5, 15), dtend: new Date(2026, 5, 17),
    allDay: true, color: '#e74c3c', attendees: [], isRecurring: false,
  };

  function allDayView(date: Date) {
    return (
      <MonthDayView
        date={date}
        events={[conference]}
        weekStartsOn={0}
        jump={{ nonce: 0, target: date }}
        onSelectDate={jest.fn()}
        onMonthChange={jest.fn()}
        onPressEvent={jest.fn()}
        onPressCell={jest.fn()}
        variant="compact"
        onOpenDay={jest.fn()}
      />
    );
  }

  it('lists the event on its start day', () => {
    expect(render(allDayView(new Date(2026, 5, 15))).queryByText('Conference')).toBeTruthy();
  });

  it('lists the event on a middle day it spans', () => {
    expect(render(allDayView(new Date(2026, 5, 16))).queryByText('Conference')).toBeTruthy();
  });

  it('lists the event on its inclusive last day', () => {
    expect(render(allDayView(new Date(2026, 5, 17))).queryByText('Conference')).toBeTruthy();
  });

  it('does not list the event the day before it starts', () => {
    expect(render(allDayView(new Date(2026, 5, 14))).queryByText('Conference')).toBeNull();
  });

  it('does not list the event the day after it ends', () => {
    expect(render(allDayView(new Date(2026, 5, 18))).queryByText('Conference')).toBeNull();
  });
});

describe('MonthDayView grid variant', () => {
  function grid(onOpenDay = jest.fn()) {
    return (
      <MonthDayView
        date={june15}
        events={[event]}
        weekStartsOn={0}
        jump={{ nonce: 0, target: june15 }}
        onSelectDate={jest.fn()}
        onMonthChange={jest.fn()}
        onPressEvent={jest.fn()}
        onPressCell={jest.fn()}
        variant="grid"
        onOpenDay={onOpenDay}
      />
    );
  }
  const layout = { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 600 } } };

  it('shows event titles in the grid once measured, and no day list', () => {
    const { getByTestId, getByText, queryByText } = render(grid());
    fireEvent(getByTestId('month-grid-pager'), 'layout', layout);
    expect(getByText('Birthday Party', { includeHiddenElements: true })).toBeTruthy();
    expect(queryByText('No events')).toBeNull();
  });

  it('opens the tapped day', () => {
    const onOpenDay = jest.fn();
    const { getByTestId } = render(grid(onOpenDay));
    fireEvent(getByTestId('month-grid-pager'), 'layout', layout);
    fireEvent.press(getByTestId('month-day-2026-06-20'));
    expect(onOpenDay.mock.calls[0][0]).toEqual(new Date(2026, 5, 20));
  });

  it('extends the last week under the floating tab bar on iOS 26', () => {
    mockNativeTabsEnabled.mockReturnValue(true);
    const { getByTestId } = render(grid());
    fireEvent(getByTestId('month-grid-pager'), 'layout', layout);
    expect(getByTestId('month-week-0')).toHaveStyle({ height: (600 - 83) / 5 });
    expect(getByTestId('month-week-4')).toHaveStyle({ height: (600 - 83) / 5 + 83 });
    mockNativeTabsEnabled.mockReturnValue(false);
  });

  it('leaves the last week alone without the floating tab bar', () => {
    const { getByTestId } = render(grid());
    fireEvent(getByTestId('month-grid-pager'), 'layout', layout);
    expect(getByTestId('month-week-4')).toHaveStyle({ height: 600 / 5 });
  });

  it('mounts the pager before the grid is measured, so jumps reach it', () => {
    mockPagerMounts = 0;
    render(grid());
    expect(mockPagerMounts).toBe(1);
  });

  it('keeps the same pager when switching between compact and grid', () => {
    mockPagerMounts = 0;
    const screen = render(view(june15));
    screen.rerender(grid());
    fireEvent(screen.getByTestId('month-grid-pager'), 'layout', layout);
    expect(mockPagerMounts).toBe(1);
  });
});
