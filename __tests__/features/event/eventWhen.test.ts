import { eventWhen } from '../../../src/features/event/utils/eventWhen';
import { formatTime } from '../../../src/utils/timeFormat';

const in24h = (date: Date) => formatTime(date, true);
const in12h = (date: Date) => formatTime(date, false);
const start = new Date(2026, 11, 29, 14);

describe('eventWhen', () => {
  it('follows the chosen time format', () => {
    const event = { dtstart: start, dtend: new Date(2026, 11, 29, 15), allDay: false };
    expect(eventWhen(event, in24h)).toBe('Dec 29, 2026 14:00 – 15:00');
    expect(eventWhen(event, in12h)).toBe('Dec 29, 2026 2:00 PM – 3:00 PM');
  });

  it('shows the last day of an event that ends on another day', () => {
    expect(eventWhen({ dtstart: start, dtend: new Date(2026, 11, 31, 9), allDay: false }, in24h))
      .toBe('Dec 29, 2026 14:00 – Dec 31, 2026 09:00');
  });

  it('shows only days for an all-day event', () => {
    const day = new Date(2026, 11, 29);
    expect(eventWhen({ dtstart: day, dtend: day, allDay: true }, in24h)).toBe('Dec 29, 2026');
    expect(eventWhen({ dtstart: day, dtend: new Date(2026, 11, 30), allDay: true }, in24h)).toBe('Dec 29, 2026 – Dec 30, 2026');
  });
});
