import { seriesDeltas, shiftedMasterInput } from '@/features/event/hooks/useMutateEvent';

const occurrence = {
  dtstart: new Date(2026, 7, 17, 9, 0),
  dtend: new Date(2026, 7, 17, 10, 0),
};

describe('seriesDeltas', () => {
  it('gives equal deltas for a move', () => {
    const d = seriesDeltas(occurrence, new Date(2026, 7, 17, 10, 0), new Date(2026, 7, 17, 11, 0));
    expect(d.deltaStart).toBe(60 * 60_000);
    expect(d.deltaEnd).toBe(60 * 60_000);
  });

  it('gives a zero start delta when only the end moved', () => {
    const d = seriesDeltas(occurrence, new Date(2026, 7, 17, 9, 0), new Date(2026, 7, 17, 10, 30));
    expect(d.deltaStart).toBe(0);
    expect(d.deltaEnd).toBe(30 * 60_000);
  });

  it('gives a zero end delta when only the start moved', () => {
    const d = seriesDeltas(occurrence, new Date(2026, 7, 17, 8, 30), new Date(2026, 7, 17, 10, 0));
    expect(d.deltaStart).toBe(-30 * 60_000);
    expect(d.deltaEnd).toBe(0);
  });
});

describe('shiftedMasterInput', () => {
  const masterBounds = {
    dtstart: new Date(2026, 7, 3, 9, 0),
    dtend: new Date(2026, 7, 3, 10, 0),
  };
  const input = {
    summary: 'Standup',
    dtstart: new Date(2026, 7, 17, 10, 0),
    dtend: new Date(2026, 7, 17, 11, 0),
  } as never;

  it('shifts the master rather than moving it to the dragged occurrence', () => {
    const next = shiftedMasterInput(input, masterBounds, 60 * 60_000, 60 * 60_000);
    expect(next.dtstart.getDate()).toBe(3);
    expect(next.dtstart.getHours()).toBe(10);
    expect(next.dtend.getHours()).toBe(11);
  });

  it('keeps every other field of the input', () => {
    const next = shiftedMasterInput(input, masterBounds, 0, 0);
    expect(next.summary).toBe('Standup');
  });
});

describe('wall-clock shifts across DST (tz-aware)', () => {
  // Europe/Paris springs forward on 2026-03-29: a fixed UTC delta would land an hour off.
  const paris = 'Europe/Paris';
  const beforeDst = {
    dtstart: new Date('2026-03-28T09:00:00.000Z'), // 10:00 CET
    dtend: new Date('2026-03-28T10:00:00.000Z'),   // 11:00 CET
  };

  it('keeps the wall digits when the shift crosses a DST transition', () => {
    const input = { summary: 'Standup', dtstart: beforeDst.dtstart, dtend: beforeDst.dtend } as never;
    const next = shiftedMasterInput(input, beforeDst, 24 * 60 * 60_000, 24 * 60 * 60_000, paris);
    // March 29 10:00 Paris wall time = 08:00 UTC (CEST), not 09:00 UTC.
    expect(next.dtstart.toISOString()).toBe('2026-03-29T08:00:00.000Z');
    expect(next.dtend.toISOString()).toBe('2026-03-29T09:00:00.000Z');
  });

  it('measures the delta in wall time, not UTC elapsed time', () => {
    const d = seriesDeltas(
      beforeDst,
      new Date('2026-03-28T10:00:00.000Z'), // 11:00 CET — one wall hour later
      new Date('2026-03-28T11:00:00.000Z'),
      paris,
    );
    expect(d.deltaStart).toBe(60 * 60_000);
    expect(d.deltaEnd).toBe(60 * 60_000);
  });

  it('falls back to UTC deltas without a zone (all-day semantics)', () => {
    const input = { summary: 'Standup', dtstart: beforeDst.dtstart, dtend: beforeDst.dtend } as never;
    const next = shiftedMasterInput(input, beforeDst, 24 * 60 * 60_000, 24 * 60 * 60_000, null);
    expect(next.dtstart.toISOString()).toBe('2026-03-29T09:00:00.000Z');
  });
});
