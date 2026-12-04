// Regression test for the Devin Review finding on account deletion:
// the month widget selection must survive the snapshot wipe, because the
// native renderer keeps its own target offset and rejects any other month.

const mockMmkvData = new Map<string, string>();
jest.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (k: string) => mockMmkvData.get(k),
    set: (k: string, v: string) => void mockMmkvData.set(k, v),
    remove: (k: string) => void mockMmkvData.delete(k),
  }),
}));

import {
  clearWidgetSnapshots,
  readMonthSelection,
  readMonthWidgetSnapshot,
  writeMonthWidgetSnapshot,
} from '../../../src/features/widget/storage/widgetStore';

function monthSnapshot(offset: number) {
  return {
    monthOffset: offset,
    monthLabel: 'x',
    weeksStartOnMonday: true,
    days: Array.from({ length: 42 }, () => ({ day: 1, inMonth: true, isToday: false, events: [] })),
  } as never;
}

describe('month widget selection persistence', () => {
  beforeEach(() => mockMmkvData.clear());

  it('records the selection when a month snapshot is written', () => {
    writeMonthWidgetSnapshot(monthSnapshot(2));
    expect(readMonthSelection()).toBe(2);
  });

  it('preserves the selection across clearWidgetSnapshots (account deletion)', () => {
    writeMonthWidgetSnapshot(monthSnapshot(1));
    clearWidgetSnapshots();
    // event snapshots are gone…
    expect(readMonthWidgetSnapshot()).toBeNull();
    // …but the navigated month selection survives, so the next render
    // targets the month the native renderer still expects
    expect(readMonthSelection()).toBe(1);
  });

  it('returns null when nothing was ever navigated', () => {
    expect(readMonthSelection()).toBeNull();
  });
});
