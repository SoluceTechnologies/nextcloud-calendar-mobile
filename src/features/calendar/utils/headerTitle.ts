import dayjs from 'dayjs';
import 'dayjs/locale/ja';
import isoWeek from 'dayjs/plugin/isoWeek';

import type { ViewMode } from '@/types';

dayjs.extend(isoWeek);

function isJapaneseLocale(locale?: string): boolean {
  return !!locale && locale.toLowerCase().startsWith('ja');
}

export function formatCalendarHeaderTitle(
  date: Date,
  viewMode: ViewMode,
  language: string,
  weekAbbr: string,
): string {
  const d = dayjs(date).locale(language);
  const ja = isJapaneseLocale(language);
  const monthYear = ja ? d.format('YYYY年M月') : d.format('MMMM YYYY');

  if (viewMode === 'week' || viewMode === 'workweek' || viewMode === '3days' || viewMode === 'day') {
    const weekLabel = ja ? `第${d.isoWeek()}週` : `${weekAbbr}${d.isoWeek()}`;
    return `${monthYear}  ·  ${weekLabel}`;
  }

  return monthYear;
}
