import { formatHour, formatTime, resolveUse24h } from '@/utils/timeFormat';

jest.mock('expo-localization', () => ({
  getCalendars: jest.fn(),
  getLocales: jest.fn(),
}));

const { getCalendars, getLocales } = jest.requireMock('expo-localization') as {
  getCalendars: jest.Mock;
  getLocales: jest.Mock;
};

function mockSystem(uses24hourClock: boolean | null, languageTag = 'en-US') {
  getCalendars.mockReturnValue([{ uses24hourClock }]);
  getLocales.mockReturnValue([{ languageTag }]);
}

describe('resolveUse24h', () => {
  it('returns true for explicit 24h regardless of system', () => {
    mockSystem(false);
    expect(resolveUse24h('24h')).toBe(true);
  });

  it('returns false for explicit 12h regardless of system', () => {
    mockSystem(true);
    expect(resolveUse24h('12h')).toBe(false);
  });

  it('auto follows the system 24-hour clock setting', () => {
    mockSystem(true);
    expect(resolveUse24h('auto')).toBe(true);
    mockSystem(false);
    expect(resolveUse24h('auto')).toBe(false);
  });

  it('auto falls back to the locale when the system cannot report', () => {
    mockSystem(null, 'fr-FR');
    expect(resolveUse24h('auto')).toBe(true);
    mockSystem(null, 'en-US');
    expect(resolveUse24h('auto')).toBe(false);
  });

  it('auto follows the device locale over the app locale', () => {
    mockSystem(null, 'en-GB');
    expect(resolveUse24h('auto', 'en')).toBe(true);
    mockSystem(null, 'en-US');
    expect(resolveUse24h('auto', 'de')).toBe(false);
  });

  it('auto falls back to the app locale when the device locale is unavailable', () => {
    mockSystem(null, 'en-US');
    getLocales.mockReturnValue([]);
    expect(resolveUse24h('auto', 'de-DE')).toBe(true);
    expect(resolveUse24h('auto', 'ja')).toBe(true);
  });

  it('auto honors OS 12-hour clock even when app locale is ja', () => {
    mockSystem(false, 'ja-JP');
    expect(resolveUse24h('auto', 'ja')).toBe(false);
  });
});

describe('formatTime', () => {
  const afternoon = new Date(2026, 8, 18, 14, 30);
  const evening = new Date(2026, 8, 18, 17, 30);
  const pastMidnight = new Date(2026, 8, 18, 0, 5);

  it('formats 24h with a zero-padded hour', () => {
    expect(formatTime(afternoon, true)).toBe('14:30');
    expect(formatTime(pastMidnight, true)).toBe('00:05');
    expect(formatTime(afternoon, true, 'ja')).toBe('14:30');
  });

  it('formats 12h', () => {
    expect(formatTime(afternoon, false)).toBe('2:30 PM');
    expect(formatTime(pastMidnight, false)).toBe('12:05 AM');
  });

  it('formats 12h naturally in Japanese', () => {
    expect(formatTime(afternoon, false, 'ja')).toBe('午後2:30');
    expect(formatTime(evening, false, 'ja')).toBe('午後5:30');
    expect(formatTime(pastMidnight, false, 'ja')).toBe('午前12:05');
  });
});

describe('formatHour', () => {
  it('formats 24h as HH:00', () => {
    expect(formatHour(0, true)).toBe('00:00');
    expect(formatHour(9, true)).toBe('09:00');
    expect(formatHour(13, true)).toBe('13:00');
    expect(formatHour(23, true)).toBe('23:00');
    expect(formatHour(13, true, 'ja')).toBe('13:00');
  });

  it('formats 12h as AM/PM', () => {
    expect(formatHour(0, false)).toBe('12 AM');
    expect(formatHour(9, false)).toBe('9 AM');
    expect(formatHour(12, false)).toBe('12 PM');
    expect(formatHour(13, false)).toBe('1 PM');
    expect(formatHour(23, false)).toBe('11 PM');
  });

  it('formats 12h in Japanese with 午前/午後', () => {
    expect(formatHour(0, false, 'ja')).toBe('午前12');
    expect(formatHour(9, false, 'ja')).toBe('午前9');
    expect(formatHour(12, false, 'ja')).toBe('午後12');
    expect(formatHour(13, false, 'ja')).toBe('午後1');
    expect(formatHour(23, false, 'ja')).toBe('午後11');
  });
});
