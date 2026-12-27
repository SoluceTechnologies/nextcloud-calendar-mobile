import { act, renderHook } from '@testing-library/react-native';
import { Alert } from 'react-native';

import { useUpdateEvent } from '@/features/event/hooks/useMutateEvent';
import { fetchEventResource, updateEvent } from '@/services/nextcloud/caldav';
import { createTalkRoom } from '@/services/nextcloud/talk';
import { HttpError } from '@/services/shared/errors';
import { insertEvents, patchByUid, restoreSeries } from '@/database/eventWrites';
import { syncCalendarDelta } from '@/database/sync';
import type { Account, CalendarEvent, CalendarMeta, CreateEventInput } from '@/types';

jest.mock('@/services/nextcloud/caldav', () => ({
  fetchEventResource: jest.fn(),
  updateEvent: jest.fn(),
}));
jest.mock('@/services/nextcloud/talk', () => ({ createTalkRoom: jest.fn() }));
jest.mock('@/database/sync', () => ({ eventKey: jest.fn(), syncCalendarDelta: jest.fn(() => Promise.resolve()) }));
jest.mock('@/database/eventWrites', () => ({
  seriesBaseUid: (uid: string) => uid.split('_occ_')[0],
  snapshotByBase: jest.fn(() => Promise.resolve([])),
  patchByUid: jest.fn(() => Promise.resolve([])),
  restoreSeries: jest.fn(() => Promise.resolve()),
  insertEvents: jest.fn(() => Promise.resolve([])),
}));

const account = { id: 'acc-1', timezone: 'Europe/Paris' } as Account;
const calendar = { id: 'personal', url: '/calendars/alice/personal/' } as CalendarMeta;
const event: CalendarEvent = {
  uid: 'lunch',
  href: '/calendars/alice/personal/lunch.ics',
  calendarId: 'personal',
  accountId: 'acc-1',
  summary: 'Lunch',
  dtstart: new Date('2026-12-28T11:00:00Z'),
  dtend: new Date('2026-12-28T12:00:00Z'),
  allDay: false,
  color: '#0082c9',
  attendees: [],
  isRecurring: false,
};
const input = {
  calendarId: 'personal',
  summary: 'Late lunch',
  allDay: false,
  dtstart: event.dtstart,
  dtend: event.dtend,
  attendees: [],
  alarms: [],
} as unknown as CreateEventInput;

function serverIcs(summary: string, start = '110000', end = '120000'): string {
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:lunch', `SUMMARY:${summary}`,
    `DTSTART:20261228T${start}Z`, `DTEND:20261228T${end}Z`, 'X-CUSTOM:kept', 'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n');
}

const fetchResource = fetchEventResource as jest.Mock;
const putResource = updateEvent as jest.Mock;

function renderUpdate() {
  return renderHook(() => useUpdateEvent(account, [calendar])).result;
}

describe('useUpdateEvent', () => {
  let alert: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    fetchResource.mockResolvedValue({ ics: serverIcs('Lunch'), etag: '"v1"' });
    putResource.mockResolvedValue(undefined);
  });

  it('writes on condition that the server copy is still the one it read', async () => {
    const result = renderUpdate();
    let outcome: unknown;
    await act(async () => { outcome = await result.current.mutateAsync({ event, input }); });

    expect(outcome).toBe('saved');
    const [, href, body, etag] = putResource.mock.calls[0];
    expect(href).toBe(event.href);
    expect(body).toContain('SUMMARY:Late lunch');
    expect(body).toContain('X-CUSTOM:kept');
    expect(etag).toBe('"v1"');
  });

  it('does not overwrite an event changed since the user opened it', async () => {
    fetchResource.mockResolvedValue({ ics: serverIcs('Lunch with Bob'), etag: '"v2"' });
    const result = renderUpdate();
    let outcome: unknown;
    await act(async () => { outcome = await result.current.mutateAsync({ event, input }); });

    expect(outcome).toBe('conflict');
    expect(putResource).not.toHaveBeenCalled();
    expect(restoreSeries).toHaveBeenCalled();
    expect(insertEvents).toHaveBeenCalledWith([expect.objectContaining({ uid: 'lunch', summary: 'Lunch with Bob' })], { trackPending: false });
    expect(alert).toHaveBeenCalledTimes(1);
    expect(syncCalendarDelta).toHaveBeenCalledWith(account, calendar, true);
  });

  it.each([
    ['a Talk room', { withTalkRoom: true }],
    ['a recurrence', { rrule: { freq: 'DAILY', interval: 1 } }],
  ])('reads the calendar again after adding %s', async (_name, added) => {
    (createTalkRoom as jest.Mock).mockResolvedValue({ url: 'https://cloud.example.com/call/abc' });
    const result = renderUpdate();
    await act(async () => { await result.current.mutateAsync({ event, input: { ...input, ...added } as CreateEventInput }); });
    expect(syncCalendarDelta).toHaveBeenCalledWith(account, calendar);
  });

  it('does not sync again after a plain save', async () => {
    const result = renderUpdate();
    await act(async () => { await result.current.mutateAsync({ event, input }); });
    expect(syncCalendarDelta).not.toHaveBeenCalled();
  });

  it('reports a conflict when the server refuses the condition', async () => {
    putResource.mockRejectedValue(new HttpError(412, 'updateEvent'));
    const result = renderUpdate();
    let outcome: unknown;
    await act(async () => { outcome = await result.current.mutateAsync({ event, input }); });

    expect(outcome).toBe('conflict');
    expect(syncCalendarDelta).toHaveBeenCalledTimes(1);
  });

  it('does not write blindly when the server copy cannot be read', async () => {
    fetchResource.mockRejectedValue(new Error('Network request failed'));
    const result = renderUpdate();
    let outcome: unknown;
    await act(async () => { outcome = await result.current.mutateAsync({ event, input }); });

    expect(outcome).toBe('failed');
    expect(putResource).not.toHaveBeenCalled();
    expect(syncCalendarDelta).not.toHaveBeenCalled();
  });

  it('sends two quick moves of the same event one after the other', async () => {
    let stored = serverIcs('Lunch');
    let finishFirstWrite: () => void = () => {};
    const firstWrite = new Promise<void>((resolve) => { finishFirstWrite = resolve; });
    fetchResource.mockImplementation(async () => ({ ics: stored }));
    putResource.mockImplementationOnce(async (_account, _href, ics: string) => { await firstWrite; stored = ics; });
    const moved = { ...event, dtstart: new Date('2026-12-28T13:00:00Z'), dtend: new Date('2026-12-28T14:00:00Z') };
    const result = renderUpdate();

    let outcomes: unknown[] = [];
    await act(async () => {
      const first = result.current.mutateAsync({
        event, input: { ...input, dtstart: moved.dtstart, dtend: moved.dtend }, datesOnly: true,
      });
      const second = result.current.mutateAsync({
        event: moved,
        input: { ...input, dtstart: new Date('2026-12-28T15:00:00Z'), dtend: new Date('2026-12-28T16:00:00Z') },
        datesOnly: true,
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(patchByUid).toHaveBeenCalledTimes(2);
      expect(fetchResource).toHaveBeenCalledTimes(1);
      finishFirstWrite();
      outcomes = await Promise.all([first, second]);
    });

    expect(outcomes).toEqual(['saved', 'saved']);
    expect(putResource.mock.calls[1][2]).toContain('DTSTART;TZID=Europe/Paris:20261228T160000');
  });
});
