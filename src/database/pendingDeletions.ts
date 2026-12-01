import { Q } from '@nozbe/watermelondb';
import type { RecurrenceEditScope } from '@/types';

import { getDatabaseInstance } from './DatabaseProvider';
import PendingDeletion from './models/PendingDeletion';
import { markPendingDeletionSuperseded, releasePending, releasePendingDeletion } from './pendingWrites';
import { safeWrite } from './utils/safeTransaction';

export interface PendingDeletionDraft {
  accountId: string;
  calendarId: string;
  href: string;
  baseUid: string;
  scope: RecurrenceEditScope;
  occurrenceStart?: number;
  cutoffDate?: string;
  isRecurring: boolean;
}

export interface PendingDeletionRecord extends PendingDeletionDraft {
  id: string;
  eventKeys: string[];
  createdAt: number;
}

const deletions = () => getDatabaseInstance().get<PendingDeletion>('pending_deletions');

export function preparePendingDeletion(
  draft: PendingDeletionDraft,
  eventKeys: readonly string[],
): PendingDeletion {
  return deletions().prepareCreate((row) => {
    row.accountId = draft.accountId;
    row.calendarId = draft.calendarId;
    row.href = draft.href;
    row.baseUid = draft.baseUid;
    row.scope = draft.scope;
    row.occurrenceStart = draft.occurrenceStart;
    row.cutoffDate = draft.cutoffDate;
    row.eventKeys = JSON.stringify(eventKeys);
    row.isRecurring = draft.isRecurring;
    row.createdAt = Date.now();
  });
}

function parseEventKeys(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === 'string') : [];
  } catch {
    return [];
  }
}

function mapRow(row: PendingDeletion): PendingDeletionRecord {
  return {
    id: row.id,
    accountId: row.accountId,
    calendarId: row.calendarId,
    href: row.href,
    baseUid: row.baseUid,
    scope: row.scope as RecurrenceEditScope,
    occurrenceStart: row.occurrenceStart,
    cutoffDate: row.cutoffDate,
    eventKeys: parseEventKeys(row.eventKeys),
    isRecurring: row.isRecurring,
    createdAt: row.createdAt,
  };
}

export async function listPendingDeletions(): Promise<PendingDeletionRecord[]> {
  const rows = await deletions().query().fetch();
  return rows.map(mapRow);
}

export async function findPendingDeletion(id: string): Promise<PendingDeletion | undefined> {
  try {
    return await deletions().find(id);
  } catch {
    return undefined;
  }
}

export async function deletePendingDeletion(id: string): Promise<void> {
  const db = getDatabaseInstance();
  await safeWrite(db, async () => {
    const row = await findPendingDeletion(id);
    if (row) await row.destroyPermanently();
  }, 10000, 'deletePendingDeletion');
}

export async function deletePendingDeletionsForResource(
  accountId: string,
  calendarId: string,
  href: string,
): Promise<number> {
  const rows = await deletions()
    .query(
      Q.where('account_id', accountId),
      Q.where('calendar_id', calendarId),
      Q.where('href', href),
    )
    .fetch();
  if (rows.length === 0) return 0;
  const db = getDatabaseInstance();
  await safeWrite(db, async () => {
    for (const row of rows) await row.destroyPermanently();
  }, 10000, 'deletePendingDeletionsForResource');
  for (const row of rows) {
    markPendingDeletionSuperseded(row.id);
    releasePendingDeletion(row.id);
    releasePending(parseEventKeys(row.eventKeys));
  }
  return rows.length;
}
