import { nextHalfHour } from '@/features/event/utils/defaultStart';

describe('nextHalfHour', () => {
  it.each([
    ['09:08', '09:30'], ['09:30', '09:30'], ['09:31', '10:00'], ['00:00', '00:00'], ['23:45', '23:30'],
  ])('starts an event created at %s at %s, on the same day', (now, expected) => {
    const [hours, minutes] = now.split(':').map(Number);
    const start = nextHalfHour(new Date(2026, 11, 28, hours, minutes, 42));
    expect(start).toEqual(new Date(2026, 11, 28, ...(expected.split(':').map(Number) as [number, number])));
  });
});
