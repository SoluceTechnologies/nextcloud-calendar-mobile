import { allocateMonthLanes, fitMonthWeeks } from '@/features/widget/core/monthLanes';
import type { MonthWidgetSegment, MonthWidgetWeek } from '@/features/widget/core/types';

function segment(uid: string, startColumn: number, endColumn: number, lane: number): MonthWidgetSegment {
  return {
    uid,
    startMs: 0,
    title: uid,
    color: '#0082C9',
    startColumn,
    endColumn,
    lane,
    continuesLeft: false,
    continuesRight: false,
  };
}

function stackedWeek(column: number, eventCount: number): MonthWidgetWeek {
  return {
    segments: Array.from({ length: eventCount }, (_, lane) => segment(`event-${lane}`, column, column, lane)),
    overflows: [],
  };
}

const emptyWeek: MonthWidgetWeek = { segments: [], overflows: [] };

describe('allocateMonthLanes', () => {
  it('gives every week the lanes it needs when the budget allows', () => {
    expect(allocateMonthLanes([5, 0, 2, 0, 0, 1], 20)).toEqual([5, 0, 2, 0, 0, 1]);
  });

  it('shares a short budget round-robin between the weeks that still need lanes', () => {
    expect(allocateMonthLanes([5, 0, 2, 0, 0, 4], 7)).toEqual([3, 0, 2, 0, 0, 2]);
  });

  it('allocates nothing without a budget', () => {
    expect(allocateMonthLanes([3, 3], 0)).toEqual([0, 0]);
    expect(allocateMonthLanes([3, 3], -2)).toEqual([0, 0]);
  });
});

describe('fitMonthWeeks', () => {
  it('shows all events of a busy day when the widget is tall enough', () => {
    const [fitted] = fitMonthWeeks([stackedWeek(3, 6)], 6);

    expect(fitted.lanes).toBe(6);
    expect(fitted.week.segments).toHaveLength(6);
    expect(fitted.week.overflows).toEqual([]);
  });

  it('gives the space of quiet weeks to the busy one', () => {
    const fitted = fitMonthWeeks([stackedWeek(2, 5), emptyWeek, emptyWeek, emptyWeek, emptyWeek, emptyWeek], 5);

    expect(fitted.map((week) => week.lanes)).toEqual([5, 0, 0, 0, 0, 0]);
    expect(fitted[0].week.overflows).toEqual([]);
  });

  it('counts the events that do not fit as overflow of their day', () => {
    const [fitted] = fitMonthWeeks([stackedWeek(4, 5)], 2);

    expect(fitted.week.segments.map((visible) => visible.lane)).toEqual([0, 1]);
    expect(fitted.week.overflows).toEqual([{ column: 4, count: 3 }]);
  });

  it('counts a hidden multi-day bar on every day it covers', () => {
    const week: MonthWidgetWeek = {
      segments: [segment('busy', 2, 2, 0), segment('trip', 1, 3, 1)],
      overflows: [],
    };

    const [fitted] = fitMonthWeeks([week], 1);

    expect(fitted.week.segments).toEqual([
      expect.objectContaining({ uid: 'busy', startColumn: 2, endColumn: 2 }),
    ]);
    expect(fitted.week.overflows).toEqual([
      { column: 1, count: 1 },
      { column: 2, count: 1 },
      { column: 3, count: 1 },
    ]);
  });

  it('caps every week at the chosen number of events per day and counts the rest', () => {
    const fitted = fitMonthWeeks([stackedWeek(1, 5), stackedWeek(5, 1)], 20, 2);

    expect(fitted.map((week) => week.lanes)).toEqual([2, 1]);
    expect(fitted[0].week.overflows).toEqual([{ column: 1, count: 3 }]);
    expect(fitted[1].week.overflows).toEqual([]);
  });

  it('still fits a capped week to a short widget', () => {
    const [fitted] = fitMonthWeeks([stackedWeek(0, 5)], 1, 3);

    expect(fitted.lanes).toBe(1);
    expect(fitted.week.overflows).toEqual([{ column: 0, count: 4 }]);
  });

  it('keeps the overflow already recorded in the snapshot', () => {
    const week: MonthWidgetWeek = { segments: [segment('kept', 0, 0, 0)], overflows: [{ column: 0, count: 2 }] };

    const [fitted] = fitMonthWeeks([week], 4);

    expect(fitted.week.overflows).toEqual([{ column: 0, count: 2 }]);
  });
});
