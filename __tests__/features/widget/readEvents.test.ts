import { observeAccountEventsQuery, observeAgendaEventsQuery, observeTodayEventsQuery } from '@/features/widget/core/readEvents';

const mockQuery = jest.fn(() => ({
  fetch: jest.fn(async (): Promise<unknown[]> => []),
  observeWithColumns: jest.fn(),
}));

jest.mock('@/database', () => ({
  database: { get: jest.fn(() => ({ query: mockQuery })) },
}));

type WhereClause = {
  type: string;
  left?: string;
  comparison?: { operator: string; right: { value: number } };
};

function endClause(): WhereClause | undefined {
  const conditions = mockQuery.mock.calls.at(-1) as WhereClause[];
  return conditions.find((c) => c.type === 'where' && c.left === 'end');
}

describe('eventsInRangeQuery', () => {
  beforeEach(() => mockQuery.mockClear());

  it('includes events whose end is exactly the range start (inclusive all-day ends)', () => {
    const now = new Date(2026, 9, 1, 15, 30);
    observeTodayEventsQuery('a1', now);
    expect(endClause()?.comparison?.operator).toBe('gte');
    expect(endClause()?.comparison?.right.value).toBe(
      new Date(2026, 9, 1).getTime(),
    );
  });

  it('keeps the same inclusive bound for multi-day windows', () => {
    const now = new Date(2026, 9, 1, 15, 30);
    observeAgendaEventsQuery('a1', 7, now);
    expect(endClause()?.comparison?.operator).toBe('gte');
  });

  it('observes every account event without date bounds so distant month writes invalidate widgets', () => {
    observeAccountEventsQuery('a1');
    const conditions = mockQuery.mock.calls.at(-1) as WhereClause[];
    expect(conditions.some((clause) => clause.left === 'account_id')).toBe(true);
    expect(conditions.some((clause) => clause.left === 'start')).toBe(false);
    expect(conditions.some((clause) => clause.left === 'end')).toBe(false);
  });
});

const mockFetchedRows: Array<Record<string, unknown>> = [];

jest.mock('@/database/mappers/event', () => ({
  mapEventToShared: (row: unknown) => row,
}));

jest.mock('@/utils/normalizeEvent', () => ({
  normalizeEvents: (events: unknown[]) => events,
}));

describe('widget event reads and completed tasks', () => {
  const { useAccountStore } = require('@/stores/accountStore');
  const { useCalendarStore } = require('@/stores/calendarStore');
  const { readUpcomingEvents, readWidgetEvents } = require('@/features/widget/core/readEvents');

  const openTask = { uid: 'open', calendarId: 'tasks', isTask: true, taskCompleted: false };
  const completedTask = { uid: 'done', calendarId: 'tasks', isTask: true, taskCompleted: true };
  const plainEvent = { uid: 'event', calendarId: 'personal' };

  beforeEach(() => {
    mockFetchedRows.splice(0, mockFetchedRows.length, openTask, completedTask, plainEvent);
    mockQuery.mockImplementation(() => ({
      fetch: jest.fn(async () => mockFetchedRows),
      observeWithColumns: jest.fn(),
    }));
    useAccountStore.setState({ activeAccountId: 'a1' });
    useCalendarStore.setState({ hiddenCalendarIds: [], widgetDisabledCalendarIds: [] });
  });

  function uidsOf(events: Array<{ uid: string }>): string[] {
    return events.map((event) => event.uid);
  }

  it('hides completed tasks when the calendar hides them', async () => {
    useCalendarStore.setState({ showCompletedTasks: false });
    expect(uidsOf(await readUpcomingEvents(7))).toEqual(['open', 'event']);
    expect(uidsOf(await readWidgetEvents(new Date(2026, 10, 1), new Date(2026, 11, 13)))).toEqual(['open', 'event']);
  });

  it('keeps completed tasks when the calendar shows them', async () => {
    useCalendarStore.setState({ showCompletedTasks: true });
    expect(uidsOf(await readUpcomingEvents(7))).toEqual(['open', 'done', 'event']);
    expect(uidsOf(await readWidgetEvents(new Date(2026, 10, 1), new Date(2026, 11, 13)))).toEqual(['open', 'done', 'event']);
  });
});
