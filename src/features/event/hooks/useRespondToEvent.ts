import { useCallback } from 'react';
import { Alert } from 'react-native';

import { fetchEventIcs, updateEvent } from '@/services/nextcloud/caldav';
import { describeMutationError } from '@/services/shared/errors';
import { seriesBaseUid, shiftSeriesDates } from '@/database/eventWrites';
import { setAttendeePartstat, type ParticipationResponse } from '@/utils/ics';
import i18n from '@/utils/i18n';
import type { Account, CalendarEvent } from '@/types';

import { useAction } from './useMutateEvent';

export interface EventResponse {
  event: CalendarEvent;
  ownAddress: string;
  response: ParticipationResponse;
}

export function useRespondToEvent(account: Account) {
  return useAction<EventResponse>(
    useCallback(
      async ({ event, ownAddress, response }) => {
        const baseUid = seriesBaseUid(event.uid);
        const attendees = event.attendees.map((attendee) =>
          attendee.email.toLowerCase() === ownAddress ? { ...attendee, partstat: response.toLowerCase() } : attendee,
        );
        await shiftSeriesDates(account.id, baseUid, 0, 0, { attendees });

        try {
          const ics = await fetchEventIcs(account, event.href);
          await updateEvent(account, event.href, setAttendeePartstat(ics, ownAddress, response));
        } catch (error) {
          await shiftSeriesDates(account.id, baseUid, 0, 0, { attendees: event.attendees });
          Alert.alert(i18n.t('event.errorUpdateFailed'), describeMutationError(error));
        }
      },
      [account],
    ),
  );
}
