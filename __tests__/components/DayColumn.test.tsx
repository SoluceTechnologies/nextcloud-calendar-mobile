import React from 'react';
import { StyleSheet } from 'react-native';
import { act, render as rtlRender, fireEvent } from '@testing-library/react-native';
import { DarkThemeWrapper, ThemeWrapper } from '../helpers/theme';
import { DayColumn } from '@/features/calendar/components/DayColumn';
import type { GridEvent } from '@/features/calendar/utils/toGridEvents';
import type { CalendarEvent } from '@/types';

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ThemeWrapper });

const date = new Date(2026, 7, 7);

function gridEvent(over: Partial<CalendarEvent> = {}): GridEvent {
  const e: CalendarEvent = {
    uid: 'u1', href: '/u1.ics', calendarId: 'c1', accountId: 'a1',
    summary: 'Standup',
    dtstart: new Date(2026, 7, 7, 9, 0), dtend: new Date(2026, 7, 7, 10, 0),
    allDay: false, color: '#0082c9', attendees: [], isRecurring: false,
    ...over,
  };
  return { title: e.summary, start: e.dtstart, end: e.dtend, color: e.color, _event: e };
}

const positioned = (e: GridEvent) => [{ event: e, leftPct: 0, widthPct: 100, zIndex: 100 }];

const now = new Date(2026, 7, 7, 12, 0);

describe('DayColumn', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(now);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('draws no horizontal rules of its own', () => {
    const { queryAllByTestId } = render(
      <DayColumn date={date} positioned={[]} hourRowHeight={60} onPressSlot={jest.fn()} onPressEvent={jest.fn()} />
    );
    expect(queryAllByTestId(/^hour-cell-/)).toHaveLength(0);
    expect(queryAllByTestId(/-line-/)).toHaveLength(0);
  });

  it('renders its events', () => {
    const { getByText } = render(
      <DayColumn date={date} positioned={positioned(gridEvent())} hourRowHeight={60} onPressSlot={jest.fn()} onPressEvent={jest.fn()} />
    );
    expect(getByText('Standup')).toBeTruthy();
  });

  it('derives the tapped hour from the vertical touch position', () => {
    const onPressSlot = jest.fn();
    const { getByTestId } = render(
      <DayColumn date={date} positioned={[]} hourRowHeight={60} onPressSlot={onPressSlot} onPressEvent={jest.fn()} />
    );

    fireEvent.press(getByTestId('day-column-surface'), { nativeEvent: { locationY: 545 } });

    expect(onPressSlot).toHaveBeenCalledTimes(1);
    const tapped: Date = onPressSlot.mock.calls[0][0];
    expect(tapped.getHours()).toBe(9);
    expect(tapped.getMinutes()).toBe(0);
    expect(tapped.getDate()).toBe(7);
  });

  it('ignores a swipe delivered as a press: a fling through weeks must not open a new event', () => {
    const onPressSlot = jest.fn();
    const { getByTestId } = render(
      <DayColumn date={date} positioned={[]} hourRowHeight={60} onPressSlot={onPressSlot} onPressEvent={jest.fn()} />
    );
    const surface = getByTestId('day-column-surface');

    fireEvent(surface, 'pressIn', { nativeEvent: { pageX: 300, pageY: 1200, locationY: 545 } });
    fireEvent.press(surface, { nativeEvent: { pageX: 1000, pageY: 1200, locationY: 0 } });

    expect(onPressSlot).not.toHaveBeenCalled();
  });

  it('takes the hour from where the finger went down', () => {
    const onPressSlot = jest.fn();
    const { getByTestId } = render(
      <DayColumn date={date} positioned={[]} hourRowHeight={60} onPressSlot={onPressSlot} onPressEvent={jest.fn()} />
    );
    const surface = getByTestId('day-column-surface');

    fireEvent(surface, 'pressIn', { nativeEvent: { pageX: 300, pageY: 1200, locationY: 545 } });
    fireEvent.press(surface, { nativeEvent: { pageX: 302, pageY: 1203, locationY: 0 } });

    expect(onPressSlot.mock.calls[0][0].getHours()).toBe(9);
  });

  it('clamps a touch past the bottom to the last hour', () => {
    const onPressSlot = jest.fn();
    const { getByTestId } = render(
      <DayColumn date={date} positioned={[]} hourRowHeight={60} onPressSlot={onPressSlot} onPressEvent={jest.fn()} />
    );

    fireEvent.press(getByTestId('day-column-surface'), { nativeEvent: { locationY: 99999 } });

    expect(onPressSlot.mock.calls[0][0].getHours()).toBe(23);
  });

  it('reports the pressed event', () => {
    const onPressEvent = jest.fn();
    const event = gridEvent();
    const { getByTestId } = render(
      <DayColumn date={date} positioned={positioned(event)} hourRowHeight={60} onPressSlot={jest.fn()} onPressEvent={onPressEvent} />
    );

    const box = getByTestId('event-box-u1');
    jest.spyOn(Date, 'now').mockReturnValue(1_000);
    fireEvent(box, 'pressIn');
    (Date.now as jest.Mock).mockReturnValue(1_120);
    fireEvent.press(box);

    expect(onPressEvent).toHaveBeenCalledWith(event);
    jest.restoreAllMocks();
  });

  it('does not report a press that lasted the whole long-press window', () => {
    const onPressEvent = jest.fn();
    const { getByTestId } = render(
      <DayColumn date={date} positioned={positioned(gridEvent())} hourRowHeight={60} onPressSlot={jest.fn()} onPressEvent={onPressEvent} />
    );

    const box = getByTestId('event-box-u1');
    jest.spyOn(Date, 'now').mockReturnValue(1_000);
    fireEvent(box, 'pressIn');
    (Date.now as jest.Mock).mockReturnValue(1_400);
    fireEvent.press(box);

    expect(onPressEvent).not.toHaveBeenCalled();
    jest.restoreAllMocks();
  });

  it('uses a single ellipsized title line in narrow columns instead of breaking words', () => {
    const { getByText } = render(
      <DayColumn date={date} positioned={positioned(gridEvent())} hourRowHeight={60} columnWidth={50} onPressSlot={jest.fn()} onPressEvent={jest.fn()} />
    );

    const title = getByText('Standup');
    expect(title.props.numberOfLines).toBe(1);
    expect(title.props.ellipsizeMode).toBe('tail');
  });

  it('keeps two title lines when the column is wide enough', () => {
    const { getByText } = render(
      <DayColumn date={date} positioned={positioned(gridEvent())} hourRowHeight={60} columnWidth={120} onPressSlot={jest.fn()} onPressEvent={jest.fn()} />
    );

    expect(getByText('Standup').props.numberOfLines).toBe(2);
  });

  it('shows the now indicator only on the current day', () => {
    const today = render(
      <DayColumn date={date} positioned={[]} hourRowHeight={60} onPressSlot={jest.fn()} onPressEvent={jest.fn()} />
    );
    expect(today.queryByTestId('now-indicator')).toBeTruthy();

    const other = render(
      <DayColumn date={new Date(2020, 0, 1)} positioned={[]} hourRowHeight={60} onPressSlot={jest.fn()} onPressEvent={jest.fn()} />
    );
    expect(other.queryByTestId('now-indicator')).toBeNull();
  });

  it('advances the now indicator position as time passes, without remounting', () => {
    const early = render(
      <DayColumn date={date} positioned={[]} hourRowHeight={60} onPressSlot={jest.fn()} onPressEvent={jest.fn()} />
    );
    const earlyTop = (early.getByTestId('now-indicator').props.style as Array<{ top?: string }>)
      .find((s) => s?.top)?.top;

    act(() => {
      jest.setSystemTime(new Date(2026, 7, 7, 13, 0));
      jest.advanceTimersByTime(60_000);
    });

    const laterTop = (early.getByTestId('now-indicator').props.style as Array<{ top?: string }>)
      .find((s) => s?.top)?.top;

    expect(earlyTop).not.toBe(laterTop);
  });

  it('applies the layout width to the event box', () => {
    const e = gridEvent();
    const { getByTestId } = render(
      <DayColumn
        date={date}
        positioned={[{ event: e, leftPct: 50, widthPct: 50, zIndex: 101 }]}
        hourRowHeight={60}
        onPressSlot={jest.fn()}
        onPressEvent={jest.fn()}
      />
    );
    const style = StyleSheet.flatten(getByTestId('event-box-u1').props.style);
    expect(style.left).toBe('50%');
    expect(style.width).toBe('50%');
  });

  it('reserves a 3px gap on the card via marginRight, not the touch target', () => {
    const { getByTestId } = render(
      <DayColumn date={date} positioned={positioned(gridEvent())} hourRowHeight={60} onPressSlot={jest.fn()} onPressEvent={jest.fn()} />
    );
    const cardStyle = StyleSheet.flatten(getByTestId('event-card-u1').props.style);
    expect(cardStyle.marginRight).toBe(3);

    const boxStyle = StyleSheet.flatten(getByTestId('event-box-u1').props.style);
    expect(boxStyle.marginRight).toBeUndefined();
  });

  it('carries its own left divider rather than stacking 24 cell borders', () => {
    const { getByTestId } = render(
      <DayColumn date={date} positioned={[]} hourRowHeight={60} onPressSlot={jest.fn()} onPressEvent={jest.fn()} />
    );
    const flat = StyleSheet.flatten(getByTestId('day-column').props.style);
    expect(flat.borderLeftWidth).toBe(1);
  });

  function cardOf(over: Partial<CalendarEvent>) {
    const event = gridEvent({ dtstart: new Date(2026, 7, 7, 14, 0), dtend: new Date(2026, 7, 7, 15, 0), ...over });
    return render(
      <DayColumn date={date} positioned={positioned(event)} hourRowHeight={60} onPressSlot={jest.fn()} onPressEvent={jest.fn()} />
    );
  }

  it('fades events that are over to an opaque lighter colour', () => {
    const { getByTestId } = render(
      <DayColumn date={date} positioned={positioned(gridEvent())} hourRowHeight={60} onPressSlot={jest.fn()} onPressEvent={jest.fn()} />
    );
    const card = StyleSheet.flatten(getByTestId('event-card-u1').props.style);
    expect(card.backgroundColor).toBe('#59aedc');
    expect(StyleSheet.flatten(getByTestId('event-box-u1').props.style).opacity).toBe(1);
  });

  it('keeps the white title of a past event white on the light theme', () => {
    const { getByText } = render(
      <DayColumn date={date} positioned={positioned(gridEvent())} hourRowHeight={60} onPressSlot={jest.fn()} onPressEvent={jest.fn()} />
    );
    expect(StyleSheet.flatten(getByText('Standup').props.style).color).toBe('#ffffff');
  });

  it('dims the title of a past event on the dark theme as well as its colour', () => {
    const { getByText, getByTestId } = rtlRender(
      <DayColumn date={date} positioned={positioned(gridEvent())} hourRowHeight={60} onPressSlot={jest.fn()} onPressEvent={jest.fn()} />,
      { wrapper: DarkThemeWrapper },
    );
    expect(StyleSheet.flatten(getByTestId('event-card-u1').props.style).backgroundColor).toBe('#065b89');
    expect(StyleSheet.flatten(getByText('Standup').props.style).color).toBe('#acacac');
  });

  it('keeps upcoming events in their calendar colour', () => {
    const card = StyleSheet.flatten(cardOf({}).getByTestId('event-card-u1').props.style);
    expect(card.backgroundColor).toBe('#0082c9');
  });

  it('strikes the title of a cancelled event', () => {
    const title = cardOf({ status: 'cancelled' }).getByText('Standup');
    expect(StyleSheet.flatten(title.props.style).textDecorationLine).toBe('line-through');
  });

  it('hatches a tentative event', () => {
    expect(cardOf({ status: 'tentative' }).queryByTestId('tentative-stripes')).not.toBeNull();
    expect(cardOf({}).queryByTestId('tentative-stripes')).toBeNull();
  });
});

