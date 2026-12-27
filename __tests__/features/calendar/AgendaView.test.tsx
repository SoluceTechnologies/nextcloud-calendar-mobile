import { createRef } from 'react';
import { FlatList } from 'react-native';
import { act, render as rtlRender } from '@testing-library/react-native';
import { ThemeWrapper } from '../../helpers/theme';
import { AgendaView, type AgendaViewHandle } from '@/features/calendar/components/AgendaView';
import type { CalendarEvent } from '@/types';

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ThemeWrapper });

function renderAgenda(onRangeChange = jest.fn()) {
  const ref = createRef<AgendaViewHandle>();
  const screen = render(
    <AgendaView
      ref={ref}
      events={[]}
      date={new Date()}
      onPressEvent={jest.fn()}
      onPressCell={jest.fn()}
      onRangeChange={onRangeChange}
    />,
  );
  return { ref, list: screen.UNSAFE_getByType(FlatList) };
}

const DAY_MS = 24 * 60 * 60 * 1000;

function rangeDays(range: { start: Date; end: Date }) {
  return Math.round((range.end.getTime() - range.start.getTime()) / DAY_MS);
}

const scrollEventAt = (y: number, contentHeight = 10_000, viewportHeight = 800) => ({
  nativeEvent: {
    contentOffset: { x: 0, y },
    contentSize: { width: 400, height: contentHeight },
    layoutMeasurement: { width: 400, height: viewportHeight },
  },
});

const userScrollTo = (list: unknown, y: number) => {
  const props = (list as { props: Record<string, (arg?: unknown) => void> }).props;
  props.onScrollBeginDrag();
  props.onScroll(scrollEventAt(y));
  props.onScrollEndDrag();
};

describe('AgendaView scrollToToday', () => {
  let scrollSpy: jest.SpyInstance;

  beforeEach(() => {
    scrollSpy = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
  });

  afterEach(() => {
    scrollSpy.mockRestore();
  });

  it('is a no-op when the list already shows today (#348)', () => {
    const { ref } = renderAgenda();

    ref.current!.scrollToToday();

    expect(scrollSpy).not.toHaveBeenCalled();
  });

  it('jumps back to today when the list is elsewhere', () => {
    const { ref, list } = renderAgenda();

    userScrollTo(list, 4000);
    ref.current!.scrollToToday();

    expect(scrollSpy).toHaveBeenCalledTimes(1);
    expect(scrollSpy).toHaveBeenCalledWith({ offset: expect.any(Number), animated: false });
  });

  it('collapses a double-press into a single scroll (#348)', () => {
    const { ref, list } = renderAgenda();

    userScrollTo(list, 4000);
    ref.current!.scrollToToday();
    ref.current!.scrollToToday();

    expect(scrollSpy).toHaveBeenCalledTimes(1);
    expect(scrollSpy).toHaveBeenCalledWith({ offset: expect.any(Number), animated: false });
  });

  it('ignores a redundant press once the jump has landed (#348)', () => {
    const { ref, list } = renderAgenda();
    const nowSpy = jest.spyOn(Date, 'now');
    let now = 1_000_000;
    nowSpy.mockImplementation(() => now);
    try {
      userScrollTo(list, 4000);
      ref.current!.scrollToToday();
      expect(scrollSpy).toHaveBeenCalledTimes(1);
      const targetY = scrollSpy.mock.calls[0][0].offset;

      list.props.onScroll(scrollEventAt(targetY));
      now += 600;
      ref.current!.scrollToToday();

      expect(scrollSpy).toHaveBeenCalledTimes(1);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('ignores a press while a jump to today is already in flight (#348)', () => {
    const { ref, list } = renderAgenda();
    const nowSpy = jest.spyOn(Date, 'now');
    let now = 1_000_000;
    nowSpy.mockImplementation(() => now);
    try {
      userScrollTo(list, 4000);
      ref.current!.scrollToToday();
      expect(scrollSpy).toHaveBeenCalledTimes(1);
      now += 600;
      ref.current!.scrollToToday();
      expect(scrollSpy).toHaveBeenCalledTimes(1);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('jumps again once the guard window has passed when genuinely away from today', () => {
    const { ref, list } = renderAgenda();
    const nowSpy = jest.spyOn(Date, 'now');
    let now = 1_000_000;
    nowSpy.mockImplementation(() => now);
    try {
      userScrollTo(list, 4000);
      ref.current!.scrollToToday();
      expect(scrollSpy).toHaveBeenCalledTimes(1);
      const targetY = scrollSpy.mock.calls[0][0].offset;

      list.props.onScroll(scrollEventAt(targetY));
      userScrollTo(list, targetY + 3000);
      now += 600;
      ref.current!.scrollToToday();

      expect(scrollSpy).toHaveBeenCalledTimes(2);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('re-issues the jump while the reported position is off-target (#348)', () => {
    const { ref, list } = renderAgenda();

    userScrollTo(list, 4000);
    ref.current!.scrollToToday();
    expect(scrollSpy).toHaveBeenCalledTimes(1);

    list.props.onScroll(scrollEventAt(0));
    expect(scrollSpy).toHaveBeenCalledTimes(2);

    list.props.onScroll(scrollEventAt(0));
    expect(scrollSpy).toHaveBeenCalledTimes(3);

    list.props.onScroll(scrollEventAt(scrollSpy.mock.calls[0][0].offset));
  });

  it('stops re-issuing once the target offset is reached', () => {
    const { ref, list } = renderAgenda();

    userScrollTo(list, 4000);
    ref.current!.scrollToToday();
    const targetY = scrollSpy.mock.calls[0][0].offset;

    list.props.onScroll(scrollEventAt(0));
    expect(scrollSpy).toHaveBeenCalledTimes(2);

    // Landed: further scroll events must not trigger more jumps
    list.props.onScroll(scrollEventAt(targetY));
    list.props.onScroll(scrollEventAt(0));
    expect(scrollSpy).toHaveBeenCalledTimes(2);
  });

  it('yields to the user when they grab the list mid-jump', () => {
    const { ref, list } = renderAgenda();

    userScrollTo(list, 4000);
    ref.current!.scrollToToday();
    expect(scrollSpy).toHaveBeenCalledTimes(1);

    list.props.onScrollBeginDrag();
    list.props.onScroll(scrollEventAt(700));
    list.props.onScrollEndDrag();

    expect(scrollSpy).toHaveBeenCalledTimes(1);
  });

  it('re-issues the jump when the list (re)measures its content', () => {
    const { ref, list } = renderAgenda();

    userScrollTo(list, 4000);
    ref.current!.scrollToToday();
    expect(scrollSpy).toHaveBeenCalledTimes(1);

    list.props.onContentSizeChange(0, 100000);
    expect(scrollSpy).toHaveBeenCalledTimes(2);

    list.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } } });
    expect(scrollSpy).toHaveBeenCalledTimes(3);
  });

  it('ignores leftover momentum events while a jump is pending (#348)', () => {
    const { ref, list } = renderAgenda();

    userScrollTo(list, 4000);
    ref.current!.scrollToToday();
    expect(scrollSpy).toHaveBeenCalledTimes(1);

    // A stale momentum-begin must not mark "user scrolling" mid-jump — the
    // pending jump would be dropped and every retry would no-op.
    list.props.onMomentumScrollBegin();
    list.props.onScroll(scrollEventAt(0));
    expect(scrollSpy).toHaveBeenCalledTimes(2);
  });
});

describe('AgendaView incremental window', () => {
  let scrollSpy: jest.SpyInstance;

  beforeEach(() => {
    scrollSpy = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
  });

  afterEach(() => {
    scrollSpy.mockRestore();
  });

  it('does not materialize the full four-year range on first render', () => {
    const { list } = renderAgenda();

    expect(list.props.data.length).toBeLessThan(150);
  });

  it('prepends past days near the start and preserves the visual anchor', () => {
    const { list } = renderAgenda();
    const initialLength = list.props.data.length;

    act(() => {
      list.props.onScrollBeginDrag();
      list.props.onScroll(scrollEventAt(100));
    });

    expect(list.props.data.length).toBe(initialLength + 60);
    const correction = scrollSpy.mock.calls.at(-1)?.[0];
    expect(correction?.animated).toBe(false);
    expect(correction?.offset).toBeGreaterThan(3000);

    act(() => {
      list.props.onScrollEndDrag();
    });
  });

  it('does not append future days for a mount-time end reached before user scrolling', () => {
    const { list } = renderAgenda();
    const initialLength = list.props.data.length;

    act(() => {
      list.props.onEndReached();
    });

    expect(list.props.data.length).toBe(initialLength);
  });

  it('reports the date range it shows so its events can be loaded for exactly that range', () => {
    const onRangeChange = jest.fn();
    const { list } = renderAgenda(onRangeChange);

    expect(rangeDays(onRangeChange.mock.calls.at(-1)[0])).toBe(91);

    act(() => {
      list.props.onScrollBeginDrag();
      list.props.onScroll(scrollEventAt(1000));
      list.props.onEndReached();
    });

    expect(rangeDays(onRangeChange.mock.calls.at(-1)[0])).toBe(151);
  });

  it('keeps the reported range when jumping back to today', () => {
    const onRangeChange = jest.fn();
    const { ref } = renderAgenda(onRangeChange);
    const callsBefore = onRangeChange.mock.calls.length;

    act(() => {
      ref.current?.scrollToToday();
    });

    expect(onRangeChange.mock.calls.length).toBe(callsBefore);
  });

  it('appends future days when the end is reached after user scrolling', () => {
    const { list } = renderAgenda();
    const initialLength = list.props.data.length;

    act(() => {
      list.props.onScrollBeginDrag();
      list.props.onScroll(scrollEventAt(1000));
      list.props.onEndReached();
    });

    expect(list.props.data.length).toBe(initialLength + 60);
  });

  it('re-issues the automatic anchor correction when events arrive after the first render', () => {
    const ref = createRef<AgendaViewHandle>();
    const props = {
      date: new Date(),
      onPressEvent: jest.fn(),
      onPressCell: jest.fn(),
    };
    const screen = render(<AgendaView ref={ref} events={[]} {...props} />);
    scrollSpy.mockClear();

    const start = new Date();
    start.setDate(start.getDate() - 10);
    start.setHours(10, 0, 0, 0);
    const end = new Date(start);
    end.setHours(11, 0, 0, 0);
    const event: CalendarEvent = {
      uid: 'late-event',
      href: 'https://example.test/late-event.ics',
      calendarId: 'calendar',
      accountId: 'account',
      summary: 'Late event',
      dtstart: start,
      dtend: end,
      allDay: false,
      color: '#0082c9',
      attendees: [],
      isRecurring: false,
    };

    screen.rerender(<AgendaView ref={ref} events={[event]} {...props} />);
    expect(scrollSpy).toHaveBeenCalledTimes(1);

    const list = screen.UNSAFE_getByType(FlatList);
    act(() => {
      list.props.onScroll(scrollEventAt(0));
    });

    expect(scrollSpy).toHaveBeenCalledTimes(2);
    expect(scrollSpy.mock.calls[1][0].offset).toBe(scrollSpy.mock.calls[0][0].offset);
  });

  it('retries the automatic correction on a timer when no scroll event is emitted', () => {
    const ref = createRef<AgendaViewHandle>();
    const props = {
      date: new Date(),
      onPressEvent: jest.fn(),
      onPressCell: jest.fn(),
    };
    const screen = render(<AgendaView ref={ref} events={[]} {...props} />);
    scrollSpy.mockClear();

    const start = new Date();
    start.setDate(start.getDate() - 10);
    start.setHours(10, 0, 0, 0);
    const end = new Date(start);
    end.setHours(11, 0, 0, 0);
    const event: CalendarEvent = {
      uid: 'late-event',
      href: 'https://example.test/late-event.ics',
      calendarId: 'calendar',
      accountId: 'account',
      summary: 'Late event',
      dtstart: start,
      dtend: end,
      allDay: false,
      color: '#0082c9',
      attendees: [],
      isRecurring: false,
    };

    jest.useFakeTimers();
    try {
      screen.rerender(<AgendaView ref={ref} events={[event]} {...props} />);
      expect(scrollSpy).toHaveBeenCalledTimes(1);

      act(() => {
        jest.advanceTimersByTime(121);
      });

      expect(scrollSpy).toHaveBeenCalledTimes(2);
      expect(scrollSpy.mock.calls[1][0].offset).toBe(scrollSpy.mock.calls[0][0].offset);
    } finally {
      jest.useRealTimers();
    }
  });

  it('honours a press while the list re-anchors below the start of today', () => {
    const ref = createRef<AgendaViewHandle>();
    const props = {
      date: new Date(),
      onPressEvent: jest.fn(),
      onPressCell: jest.fn(),
    };
    const screen = render(<AgendaView ref={ref} events={[]} {...props} />);
    const list = screen.UNSAFE_getByType(FlatList);
    const { data, getItemLayout, initialScrollIndex } = list.props;
    userScrollTo(list, getItemLayout(data, initialScrollIndex).offset + 40);

    const start = new Date();
    start.setDate(start.getDate() - 10);
    start.setHours(10, 0, 0, 0);
    const end = new Date(start);
    end.setHours(11, 0, 0, 0);
    const event: CalendarEvent = {
      uid: 'late-event',
      href: 'https://example.test/late-event.ics',
      calendarId: 'calendar',
      accountId: 'account',
      summary: 'Late event',
      dtstart: start,
      dtend: end,
      allDay: false,
      color: '#0082c9',
      attendees: [],
      isRecurring: false,
    };
    scrollSpy.mockClear();
    screen.rerender(<AgendaView ref={ref} events={[event]} {...props} />);
    expect(scrollSpy).toHaveBeenCalledTimes(1);
    const anchoredOffset = scrollSpy.mock.calls[0][0].offset;

    ref.current!.scrollToToday();

    expect(scrollSpy).toHaveBeenCalledTimes(2);
    expect(scrollSpy.mock.calls[1][0].offset).toBe(anchoredOffset - 40);
  });
});
