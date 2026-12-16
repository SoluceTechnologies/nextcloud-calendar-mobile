import { act, renderHook } from '@testing-library/react-native';
import { useMinutePast, useMinuteSameDay } from '@/features/calendar/hooks/useMinuteClock';

describe('useMinuteClock', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 5, 10, 10, 0, 0));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('does not rerender a past-state consumer while the boolean is unchanged', () => {
    const event = { dtend: new Date(2026, 5, 10, 10, 30, 0), allDay: false };
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return useMinutePast(event);
    });

    expect(result.current).toBe(false);
    const initialRenders = renders;

    act(() => {
      jest.advanceTimersByTime(60_000);
    });

    expect(result.current).toBe(false);
    expect(renders).toBe(initialRenders);
  });

  it('rerenders a past-state consumer when the event end is crossed', () => {
    const event = { dtend: new Date(2026, 5, 10, 10, 2, 0), allDay: false };
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return useMinutePast(event);
    });

    expect(result.current).toBe(false);

    act(() => {
      jest.advanceTimersByTime(3 * 60_000);
    });

    expect(result.current).toBe(true);
    expect(renders).toBeGreaterThan(1);
  });

  it('updates the current-day marker only when the calendar day changes', () => {
    const date = new Date(2026, 5, 10, 12, 0, 0);
    const { result } = renderHook(() => useMinuteSameDay(date));

    expect(result.current).toBe(true);

    act(() => {
      jest.setSystemTime(new Date(2026, 5, 11, 0, 1, 0));
      jest.advanceTimersByTime(60_000);
    });

    expect(result.current).toBe(false);
  });
});
