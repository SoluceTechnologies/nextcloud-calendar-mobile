import 'dayjs/locale/de';
import { formatCalendarHeaderTitle } from '@/features/calendar/utils/headerTitle';

describe('formatCalendarHeaderTitle', () => {
  const dec4 = new Date(2026, 11, 4, 12, 0); // 2026-12-04 (ISO week 49)

  it('formats Japanese month/year as YYYY年M月', () => {
    expect(formatCalendarHeaderTitle(dec4, 'month', 'ja', '週')).toBe('2026年12月');
    expect(formatCalendarHeaderTitle(dec4, 'schedule', 'ja', '週')).toBe('2026年12月');
  });

  it('formats Japanese week numbers as 第N週', () => {
    expect(formatCalendarHeaderTitle(dec4, 'week', 'ja', '週')).toBe('2026年12月  ·  第49週');
    expect(formatCalendarHeaderTitle(dec4, 'workweek', 'ja', '週')).toBe('2026年12月  ·  第49週');
    expect(formatCalendarHeaderTitle(dec4, '3days', 'ja', '週')).toBe('2026年12月  ·  第49週');
    expect(formatCalendarHeaderTitle(dec4, 'day', 'ja', '週')).toBe('2026年12月  ·  第49週');
  });

  it('preserves existing English and German formatting', () => {
    expect(formatCalendarHeaderTitle(dec4, 'month', 'en', 'W')).toBe('December 2026');
    expect(formatCalendarHeaderTitle(dec4, 'week', 'en', 'W')).toBe('December 2026  ·  W49');
    expect(formatCalendarHeaderTitle(dec4, 'week', 'de', 'KW')).toBe('Dezember 2026  ·  KW49');
  });
});
