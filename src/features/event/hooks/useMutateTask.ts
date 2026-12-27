import { useCallback } from 'react';
import { Alert } from 'react-native';

import { describeMutationError } from '@/services/shared/errors';
import { patchEvent } from '@/database/eventWrites';
import { editServerCopy, writeOptimistically } from '@/features/event/utils/serverWrites';
import { setVtodoCompleted } from '@/utils/vtodo';
import i18n from '@/utils/i18n';
import type { Account, CalendarEvent } from '@/types';

import { useAction } from './useMutateEvent';

export function useToggleTask(account: Account) {
  return useAction<CalendarEvent>(
    useCallback(
      async (event) => {
        if (!event.isTask || event.readOnly || event.isRecurring) return;
        const next = !event.taskCompleted;

        try {
          await writeOptimistically(
            event,
            () => patchEvent(event, {
              taskStatus: next ? 'COMPLETED' : 'NEEDS-ACTION',
              taskCompletedAt: next ? new Date() : undefined,
              taskPercent: next ? 100 : 0,
            }),
            () => editServerCopy(account, event.href, (ics) => setVtodoCompleted(ics, next)),
          );
        } catch (error) {
          Alert.alert(i18n.t('event.errorUpdateFailed'), describeMutationError(error));
        }
      },
      [account],
    ),
  );
}
