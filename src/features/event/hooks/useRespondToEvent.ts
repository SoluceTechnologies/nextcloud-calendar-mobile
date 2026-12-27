import { useCallback } from 'react';
import { Alert } from 'react-native';

import { describeMutationError } from '@/services/shared/errors';
import { patchSeries } from '@/database/eventWrites';
import { editServerCopy, writeOptimistically } from '@/features/event/utils/serverWrites';
import { answerInvitation } from '@/utils/icsEdit';
import type { ParticipationResponse } from '@/utils/ics';
import i18n from '@/utils/i18n';
import type { Account, CalendarEvent } from '@/types';

import { useAction } from './useMutateEvent';

export interface EventResponse {
  event: CalendarEvent;
  ownAddress: string;
  response: ParticipationResponse;
}

const NO_ANSWER = 'needs-action';

export function useRespondToEvent(account: Account) {
  return useAction<EventResponse>(
    useCallback(
      async ({ event, ownAddress, response }) => {
        const answerOf = ({ attendees }: CalendarEvent) =>
          (attendees.find(({ email }) => email.toLowerCase() === ownAddress)?.partstat ?? NO_ANSWER).toLowerCase();
        const previous = answerOf(event);

        try {
          await writeOptimistically(
            event,
            () => patchSeries(event, (occurrence) => {
              if (occurrence.uid !== event.uid && ![previous, NO_ANSWER].includes(answerOf(occurrence))) return undefined;
              return {
                attendees: occurrence.attendees.map((attendee) =>
                  attendee.email.toLowerCase() === ownAddress ? { ...attendee, partstat: response.toLowerCase() } : attendee),
              };
            }),
            () => editServerCopy(account, event.href, (ics) => answerInvitation(ics, event, ownAddress, response)),
          );
        } catch (error) {
          Alert.alert(i18n.t('event.errorUpdateFailed'), describeMutationError(error));
        }
      },
      [account],
    ),
  );
}
