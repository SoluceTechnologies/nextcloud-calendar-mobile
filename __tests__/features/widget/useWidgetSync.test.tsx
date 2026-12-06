import { renderHook } from '@testing-library/react-native';

import { useAccountStore } from '@/stores/accountStore';

const mockSyncWidget = jest.fn();
jest.mock('@/features/widget/sync/syncWidget', () => ({
  syncWidget: (...args: unknown[]) => mockSyncWidget(...args),
}));

jest.mock('@/features/widget/sync/backgroundSync', () => ({
  registerWidgetBackgroundSync: jest.fn(),
  unregisterWidgetBackgroundSync: jest.fn(),
}));

jest.mock('@/features/widget/surfaces/liveActivity', () => ({
  liveActivity: { isSupported: () => false, update: jest.fn(), clear: jest.fn() },
}));

const mockInvalidateMonthWindow = jest.fn();
jest.mock('@/features/widget/surfaces/homeWidget/homeWidget', () => ({
  homeWidget: { isSupported: () => false, update: jest.fn(), clear: jest.fn() },
  invalidateWidgetMonthWindow: (...args: unknown[]) => mockInvalidateMonthWindow(...args),
}));

const observerCallbacks: Array<() => void> = [];
function fakeQuery(..._args: unknown[]) {
  return {
    observeWithColumns: () => ({
      subscribe: (callback: () => void) => {
        observerCallbacks.push(callback);
        return { unsubscribe: jest.fn() };
      },
    }),
  };
}

const mockObserveAccountEventsQuery = jest.fn(fakeQuery);
const mockObserveAgendaEventsQuery = jest.fn(fakeQuery);
const mockObserveMonthWidgetEventsQuery = jest.fn(fakeQuery);

jest.mock('@/features/widget/core/readEvents', () => ({
  observeAccountEventsQuery: (...args: unknown[]) => mockObserveAccountEventsQuery(...args),
  observeAgendaEventsQuery: (...args: unknown[]) => mockObserveAgendaEventsQuery(...args),
  observeMonthWidgetEventsQuery: (...args: unknown[]) => mockObserveMonthWidgetEventsQuery(...args),
}));

import { useWidgetSync } from '@/features/widget/hooks/useWidgetSync';

describe('useWidgetSync event observation', () => {
  beforeEach(() => {
    observerCallbacks.length = 0;
    mockSyncWidget.mockClear();
    mockInvalidateMonthWindow.mockClear();
    mockObserveAccountEventsQuery.mockClear();
    mockObserveAgendaEventsQuery.mockClear();
    mockObserveMonthWidgetEventsQuery.mockClear();
    useAccountStore.setState({ activeAccountId: 'account-1' });
  });

  it('subscribes to an account-wide events query so writes in distant months invalidate the widget cache', () => {
    const { unmount } = renderHook(() => useWidgetSync());

    expect(mockObserveAccountEventsQuery).toHaveBeenCalledWith('account-1');
    expect(observerCallbacks.length).toBeGreaterThan(0);

    mockSyncWidget.mockClear();
    const callback = observerCallbacks[0];
    callback();

    expect(mockInvalidateMonthWindow).toHaveBeenCalled();
    expect(mockSyncWidget).toHaveBeenCalled();
    unmount();
  });
});
