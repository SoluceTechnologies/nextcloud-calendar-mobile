import { renderHook, act, waitFor } from '@testing-library/react-native';
import { Subject } from 'rxjs';

import { EVENT_SEARCH_SQL, useEventsForRange, useEventsForSearch } from '@/database/useEvents';
import { useDatabase } from '@/database/DatabaseProvider';

jest.mock('@/database/DatabaseProvider', () => ({
  useDatabase: jest.fn(),
}));

function makeRow(
  id: string,
  startMs: number,
  endMs: number,
  summary = 'Event',
) {
  return {
    id,
    accountId: 'a1',
    calendarId: 'c1',
    uid: id,
    href: `/${id}.ics`,
    summary,
    description: undefined,
    location: undefined,
    start: startMs,
    end: endMs,
    allDay: false,
    color: '#0082c9',
    attendees: undefined,
    organizerEmail: undefined,
    talkUrl: undefined,
    isRecurring: false,
    rrule: undefined,
    recurrenceId: undefined,
    alarmMinutes: undefined,
    alarms: undefined,
    isTask: false,
  };
}

describe('useEventsForRange', () => {
  let eventsSubject: Subject<unknown[]>;
  let mockDatabase: { get: jest.Mock };

  beforeEach(() => {
    eventsSubject = new Subject<unknown[]>();
    const mockCollection = {
      query: jest.fn(() => ({
        observeWithColumns: jest.fn(() => eventsSubject.asObservable()),
      })),
    };
    mockDatabase = { get: jest.fn(() => mockCollection) };
    (useDatabase as jest.Mock).mockReturnValue(mockDatabase);
  });

  it('queries events whose end is on or after the range start (inclusive all-day ends)', () => {
    const start = new Date('2026-08-25T00:00:00.000Z');
    const end = new Date('2026-08-26T00:00:00.000Z');
    const mockCollection = {
      query: jest.fn(() => ({
        observeWithColumns: jest.fn(() => new Subject<unknown[]>().asObservable()),
      })),
    };
    (useDatabase as jest.Mock).mockReturnValue({ get: jest.fn(() => mockCollection) });

    renderHook(() => useEventsForRange('a1', start, end));

    const conditions = mockCollection.query.mock.calls[0] as Array<{
      type: string;
      left?: string;
      comparison?: { operator: string; right: { value: number } };
    }>;
    const endClause = conditions.find((c) => c.type === 'where' && c.left === 'end');
    expect(endClause?.comparison?.operator).toBe('gte');
    expect(endClause?.comparison?.right.value).toBe(start.getTime());
  });

  it('maps events on first emission', async () => {
    const start = new Date('2026-08-25T08:00:00.000Z');
    const end = new Date('2026-08-25T20:00:00.000Z');
    const { result } = renderHook(() => useEventsForRange('a1', start, end));
    const row = makeRow(
      'e1',
      Date.parse('2026-08-25T10:00:00.000Z'),
      Date.parse('2026-08-25T11:00:00.000Z'),
      'Drag Test',
    );

    act(() => { eventsSubject.next([row]); });

    await waitFor(() => expect(result.current).toHaveLength(1));
    expect(result.current[0].summary).toBe('Drag Test');
    expect(result.current[0].dtstart).toEqual(
      new Date('2026-08-25T10:00:00.000Z'),
    );
  });

  it('updates when the same row instance is re-emitted with changed start/end', async () => {
    const start = new Date('2026-08-25T08:00:00.000Z');
    const end = new Date('2026-08-25T20:00:00.000Z');
    const { result } = renderHook(() => useEventsForRange('a1', start, end));
    const row = makeRow(
      'e1',
      Date.parse('2026-08-25T10:00:00.000Z'),
      Date.parse('2026-08-25T11:00:00.000Z'),
    );

    act(() => { eventsSubject.next([row]); });
    await waitFor(() => expect(result.current).toHaveLength(1));
    expect(result.current[0].dtstart).toEqual(
      new Date('2026-08-25T10:00:00.000Z'),
    );

    // WatermelonDB can re-use the same model instance; only the start/end
    // values changed, which is exactly what happens after a drag-and-drop.
    row.start = Date.parse('2026-08-25T12:00:00.000Z');
    row.end = Date.parse('2026-08-25T13:00:00.000Z');
    act(() => { eventsSubject.next([row]); });

    await waitFor(() => expect(result.current[0].dtstart).toEqual(
      new Date('2026-08-25T12:00:00.000Z'),
    ));
  });

  it('updates when only the summary changes and start/end stay the same', async () => {
    const start = new Date('2026-08-25T08:00:00.000Z');
    const end = new Date('2026-08-25T20:00:00.000Z');
    const { result } = renderHook(() => useEventsForRange('a1', start, end));
    const row = makeRow(
      'e1',
      Date.parse('2026-08-25T10:00:00.000Z'),
      Date.parse('2026-08-25T11:00:00.000Z'),
      'Old title',
    );

    act(() => { eventsSubject.next([row]); });
    await waitFor(() => expect(result.current[0].summary).toBe('Old title'));

    row.summary = 'New title';
    act(() => { eventsSubject.next([row]); });

    await waitFor(() => expect(result.current[0].summary).toBe('New title'));
  });

  it('does not re-emit when rows are recreated with identical content (delta sync rewrite)', async () => {
    const start = new Date('2026-08-25T08:00:00.000Z');
    const end = new Date('2026-08-25T20:00:00.000Z');
    const { result } = renderHook(() => useEventsForRange('a1', start, end));
    const row = makeRow(
      'e1',
      Date.parse('2026-08-25T10:00:00.000Z'),
      Date.parse('2026-08-25T11:00:00.000Z'),
    );

    act(() => { eventsSubject.next([row]); });
    await waitFor(() => expect(result.current).toHaveLength(1));
    const firstReference = result.current;

    // The delta sync deletes and re-inserts rows: the WatermelonDB id changes
    // but every user-visible field stays the same — the UI must not re-render.
    const recreated = { ...makeRow(
      'e1',
      Date.parse('2026-08-25T10:00:00.000Z'),
      Date.parse('2026-08-25T11:00:00.000Z'),
    ), id: 'brand-new-row-id' };
    act(() => { eventsSubject.next([recreated]); });

    // Give the subscription a chance to propagate, then assert identity.
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(result.current).toBe(firstReference);
  });

  it('updates when only the alarms column changes (multi-alarm edit)', async () => {
    const start = new Date('2026-08-25T08:00:00.000Z');
    const end = new Date('2026-08-25T20:00:00.000Z');
    const { result } = renderHook(() => useEventsForRange('a1', start, end));
    const row = {
      ...makeRow(
        'e1',
        Date.parse('2026-08-25T10:00:00.000Z'),
        Date.parse('2026-08-25T11:00:00.000Z'),
      ),
      alarmMinutes: 15,
      alarms: '[15]',
    };

    act(() => { eventsSubject.next([row]); });
    await waitFor(() => expect(result.current).toHaveLength(1));
    const before = result.current;

    row.alarms = '[15,5]';
    act(() => { eventsSubject.next([row]); });

    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(result.current).not.toBe(before);
  });

  it.each([
    ['taskStatus', 'COMPLETED'],
    ['taskCompletedAt', Date.parse('2026-08-25T12:00:00.000Z')],
    ['taskPercent', 100],
    ['attachments', '[{"uri":"https://cloud.example.com/f.pdf"}]'],
  ])('updates when only %s changes', async (column, value) => {
    const start = new Date('2026-08-25T08:00:00.000Z');
    const end = new Date('2026-08-25T20:00:00.000Z');
    const { result } = renderHook(() => useEventsForRange('a1', start, end));
    const row: Record<string, unknown> = {
      ...makeRow(
        'e1',
        Date.parse('2026-08-25T10:00:00.000Z'),
        Date.parse('2026-08-25T11:00:00.000Z'),
      ),
      isTask: true,
    };

    act(() => { eventsSubject.next([row]); });
    await waitFor(() => expect(result.current).toHaveLength(1));
    const before = result.current;

    row[column] = value;
    act(() => { eventsSubject.next([row]); });

    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
    expect(result.current).not.toBe(before);
  });
});

describe('useEventsForSearch', () => {
  let tableChanges: Subject<unknown>;
  let fetchRaw: jest.Mock;
  let mockCollection: { query: jest.Mock };

  function searchRow(uid: string, overrides: Record<string, unknown> = {}) {
    return {
      uid,
      href: `/${uid}.ics`,
      calendar_id: 'c1',
      summary: 'Lunch',
      description: null,
      location: 'Canteen',
      start: Date.parse('2026-08-25T10:00:00.000Z'),
      end: Date.parse('2026-08-25T11:00:00.000Z'),
      all_day: 0,
      color: '#0082c9',
      event_color: null,
      attendees: '[{"email":"bob@example.org","displayName":"Bob"}]',
      is_recurring: 1,
      ...overrides,
    };
  }

  beforeEach(() => {
    tableChanges = new Subject<unknown>();
    fetchRaw = jest.fn(() => Promise.resolve([searchRow('e1')]));
    mockCollection = { query: jest.fn(() => ({ unsafeFetchRaw: fetchRaw })) };
    (useDatabase as jest.Mock).mockReturnValue({
      get: jest.fn(() => mockCollection),
      withChangesForTables: jest.fn(() => tableChanges.asObservable()),
    });
  });

  it('reads only the searched columns of the account, without hydrating models', async () => {
    const { result } = renderHook(() => useEventsForSearch('a1'));
    act(() => { tableChanges.next(null); });

    await waitFor(() => expect(result.current).toHaveLength(1));
    expect(mockCollection.query).toHaveBeenCalledWith({ type: 'sqlQuery', sql: EVENT_SEARCH_SQL, values: ['a1'] });
    expect(EVENT_SEARCH_SQL).not.toMatch(/\*|rrule|alarms|attachments|organizer_email/);
    expect(result.current[0]).toEqual({
      uid: 'e1',
      href: '/e1.ics',
      calendarId: 'c1',
      accountId: 'a1',
      summary: 'Lunch',
      description: undefined,
      location: 'Canteen',
      dtstart: new Date('2026-08-25T10:00:00.000Z'),
      dtend: new Date('2026-08-25T11:00:00.000Z'),
      allDay: false,
      color: '#0082c9',
      attendees: [{ email: 'bob@example.org', displayName: 'Bob' }],
      isRecurring: true,
    });
  });

  it('prefers the event colour over the calendar colour', async () => {
    fetchRaw.mockResolvedValue([searchRow('e1', { event_color: '#ff0000' })]);
    const { result } = renderHook(() => useEventsForSearch('a1'));
    act(() => { tableChanges.next(null); });
    await waitFor(() => expect(result.current[0]?.color).toBe('#ff0000'));
  });

  it('refetches when the events table changes', async () => {
    const { result } = renderHook(() => useEventsForSearch('a1'));
    act(() => { tableChanges.next(null); });
    await waitFor(() => expect(result.current).toHaveLength(1));

    fetchRaw.mockResolvedValue([searchRow('e1'), searchRow('e2')]);
    act(() => { tableChanges.next({}); });

    await waitFor(() => expect(result.current.map((event) => event.uid)).toEqual(['e1', 'e2']));
  });

  it('keeps the latest fetch when an older one resolves last', async () => {
    let resolveFirst: (rows: unknown[]) => void = () => {};
    fetchRaw
      .mockReturnValueOnce(new Promise((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce([searchRow('fresh')]);
    const { result } = renderHook(() => useEventsForSearch('a1'));
    act(() => { tableChanges.next(null); });
    act(() => { tableChanges.next({}); });
    await waitFor(() => expect(result.current.map((event) => event.uid)).toEqual(['fresh']));

    await act(async () => { resolveFirst([searchRow('stale')]); });
    expect(result.current.map((event) => event.uid)).toEqual(['fresh']);
  });

  it('queries nothing without an account', () => {
    const { result } = renderHook(() => useEventsForSearch(null));
    expect(mockCollection.query).not.toHaveBeenCalled();
    expect(result.current).toEqual([]);
  });
});
