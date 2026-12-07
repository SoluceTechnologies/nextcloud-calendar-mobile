import { clipSpansToLanes, laneCountsByColumn } from '@/features/calendar/utils/monthLayout';

import type { MonthWidgetWeek } from './types';

const DAYS_PER_WEEK = 7;

export interface FittedMonthWeek {
  week: MonthWidgetWeek;
  lanes: number;
}

export function allocateMonthLanes(laneDemands: number[], laneBudget: number): number[] {
  const allocated = laneDemands.map(() => 0);
  let remaining = Math.max(0, laneBudget);
  let granted = true;
  while (remaining > 0 && granted) {
    granted = false;
    laneDemands.forEach((demand, weekIndex) => {
      if (!(remaining > 0 && allocated[weekIndex] < demand)) return;

      allocated[weekIndex]++;
      remaining--;
      granted = true;
    });
  }
  return allocated;
}

export function fitMonthWeeks(
  weeks: MonthWidgetWeek[],
  laneBudget: number,
  maxLanesPerWeek = Number.POSITIVE_INFINITY,
): FittedMonthWeek[] {
  const laneDemands = weeks.map((week) => Math.min(
    maxLanesPerWeek,
    Math.max(0, ...laneCountsByColumn(week.segments, DAYS_PER_WEEK)),
  ));
  const allocated = allocateMonthLanes(laneDemands, laneBudget);
  return weeks.map((week, weekIndex) => {
    const lanes = allocated[weekIndex];
    const hiddenCounts = Array.from(
      { length: DAYS_PER_WEEK },
      (_, column) => week.overflows.find((overflow) => overflow.column === column)?.count ?? 0,
    );
    return {
      week: clipSpansToLanes(week.segments, Array.from({ length: DAYS_PER_WEEK }, () => lanes), hiddenCounts),
      lanes,
    };
  });
}
