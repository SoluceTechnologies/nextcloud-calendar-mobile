import { act, renderHook } from '@testing-library/react-native';
import { Alert } from 'react-native';

import { useRespondToEvent } from '@/features/event/hooks/useRespondToEvent';
import { fetchEventIcs, updateEvent } from '@/services/nextcloud/caldav';
import { shiftSeriesDates } from '@/database/eventWrites';
import type { Account, CalendarEvent } from '@/types';

jest.mock('@/services/nextcloud/caldav', () => ({
  fetchEventIcs: jest.fn(),
  updateEvent: jest.fn(),
}));
jest.mock('@/database/eventWrites', () => ({
  seriesBaseUid: (uid: string) => uid.split('_occ_')[0],
  shiftSeriesDates: jest.fn(() => Promise.resolve([])),
}));

const account = { id: 'acc-1' } as Account;
const serverIcs = [
  'BEGIN:VCALENDAR',
  'BEGIN:VEVENT',
  'UID:standup',
  'ORGANIZER:mailto:bob@example.org',
  'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:alice@example.org',
  'END:VEVENT',
  'END:VCALENDAR',
  '',
].join('\r\n');
const attendees = [
  { email: 'bob@example.org', partstat: 'accepted' },
  { email: 'Alice@example.org', partstat: 'needs-action' },
];
const occurrence = {
  uid: 'standup_occ_1765098000',
  href: '/calendars/alice/personal/standup.ics',
  attendees,
} as CalendarEvent;

describe('useRespondToEvent', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (fetchEventIcs as jest.Mock).mockResolvedValue(serverIcs);
    (updateEvent as jest.Mock).mockResolvedValue(undefined);
  });

  it('marks the whole series locally and puts the answer on the server copy', async () => {
    const { result } = renderHook(() => useRespondToEvent(account));
    await act(() => result.current.mutateAsync({ event: occurrence, ownAddress: 'alice@example.org', response: 'TENTATIVE' }));

    expect(shiftSeriesDates).toHaveBeenCalledWith('acc-1', 'standup', 0, 0, {
      attendees: [attendees[0], { email: 'Alice@example.org', partstat: 'tentative' }],
    });
    expect(fetchEventIcs).toHaveBeenCalledWith(account, occurrence.href);
    const [, href, body] = (updateEvent as jest.Mock).mock.calls[0];
    expect(href).toBe(occurrence.href);
    expect(body).toContain('ATTENDEE;PARTSTAT=TENTATIVE:mailto:alice@example.org');
  });

  it('restores the previous answer when the server refuses it', async () => {
    (updateEvent as jest.Mock).mockRejectedValue(new Error('HTTP 412'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const { result } = renderHook(() => useRespondToEvent(account));
    await act(() => result.current.mutateAsync({ event: occurrence, ownAddress: 'alice@example.org', response: 'DECLINED' }));

    expect(shiftSeriesDates).toHaveBeenLastCalledWith('acc-1', 'standup', 0, 0, { attendees });
    expect(alert).toHaveBeenCalled();
  });
});
