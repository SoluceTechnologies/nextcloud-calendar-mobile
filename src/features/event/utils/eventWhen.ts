import dayjs from 'dayjs';
import localizedFormat from 'dayjs/plugin/localizedFormat';

import type { CalendarEvent } from '@/types';

dayjs.extend(localizedFormat);

export function eventWhen(
  { dtstart, dtend, allDay }: Pick<CalendarEvent, 'dtstart' | 'dtend' | 'allDay'>,
  formatTime: (date: Date) => string,
): string {
  const startDay = dayjs(dtstart).format('ll');
  const endDay = dayjs(dtend).format('ll');
  if (allDay) return startDay === endDay ? startDay : `${startDay} – ${endDay}`;
  const end = startDay === endDay ? formatTime(dtend) : `${endDay} ${formatTime(dtend)}`;
  return `${startDay} ${formatTime(dtstart)} – ${end}`;
}
