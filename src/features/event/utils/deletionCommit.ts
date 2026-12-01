import dayjs from 'dayjs';

import { deleteEvent, fetchEventIcs, updateEvent, putEvent, buildEventHref } from '@/services/nextcloud/caldav';
import { enqueueForResource } from '@/services/shared/writeQueue';
import { injectExdate, truncateRruleUntil } from '@/utils/ics';
import type { Account, CalendarMeta, RecurrenceEditScope } from '@/types';
import { deletePendingDeletionsForResource } from '@/database/pendingDeletions';
import { consumePendingDeletionSuperseded } from '@/database/pendingWrites';

import { resolveTimezone } from './timezone';

export interface DeletionCommitInput {
  href: string;
  scope: RecurrenceEditScope;
  occurrenceStart?: number;
  cutoffDate?: string;
  isRecurring: boolean;
  pendingDeletionId?: string;
}

export class PendingDeletionSupersededError extends Error {
  constructor() {
    super('Pending deletion superseded by a newer write');
    this.name = 'PendingDeletionSupersededError';
  }
}

function isNotFoundError(error: unknown): boolean {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    return (error as { status?: unknown }).status === 404;
  }
  return error instanceof Error && /\b404\b/.test(error.message);
}

function masterVeventBlock(ics: string): string {
  return (ics.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) ?? [])
    .find((block) => !/^RECURRENCE-ID[;:]/m.test(block)) ?? '';
}

export async function commitEventDeletion(account: Account, input: DeletionCommitInput): Promise<void> {
  await enqueueForResource(`${account.id}|${input.href}`, async () => {
    if (input.pendingDeletionId && consumePendingDeletionSuperseded(input.pendingDeletionId)) {
      throw new PendingDeletionSupersededError();
    }
    if (!input.isRecurring || input.scope === 'all') {
      try {
        await deleteEvent(account, input.href);
      } catch (error) {
        if (!isNotFoundError(error)) throw error;
      }
      return;
    }

    let masterIcs: string;
    try {
      masterIcs = await fetchEventIcs(account, input.href);
    } catch (error) {
      if (isNotFoundError(error)) return;
      throw error;
    }

    if (input.occurrenceStart === undefined) {
      throw new Error('Missing occurrence start for scoped recurring deletion');
    }
    const occurrence = new Date(input.occurrenceStart);
    if (input.scope === 'this') {
      await updateEvent(account, input.href, injectExdate(masterIcs, occurrence, resolveTimezone(account)));
    } else if (input.scope === 'thisAndFollowing') {
      const masterIsAllDay = /^DTSTART[^:\r\n]*:\d{8}\r?$/m.test(masterVeventBlock(masterIcs));
      const oneDayBefore = input.cutoffDate && masterIsAllDay
        ? dayjs(input.cutoffDate).subtract(1, 'day').toDate()
        : dayjs(occurrence).subtract(1, 'day').endOf('day').toDate();
      await updateEvent(account, input.href, truncateRruleUntil(masterIcs, oneDayBefore));
    }
  });
}

// Un PUT qui réutilise la même URL CalDAV est une intention plus récente que la
// suppression en attente. Il doit donc être sérialisé avec un replay déjà en
// vol, puis superseder les lignes journal correspondantes après succès serveur.
export async function putEventSupersedingDeletion(
  account: Account,
  calendar: CalendarMeta,
  uid: string,
  ics: string,
): Promise<void> {
  const href = buildEventHref(calendar, uid);
  await enqueueForResource(`${account.id}|${href}`, async () => {
    await putEvent(account, calendar, uid, ics);
    await deletePendingDeletionsForResource(account.id, calendar.id, href);
  });
}
