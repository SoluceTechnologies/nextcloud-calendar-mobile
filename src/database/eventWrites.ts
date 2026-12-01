import { Model, Q } from '@nozbe/watermelondb';

import type { CalendarEvent } from '@/types';

import { getDatabaseInstance } from './DatabaseProvider';
import { mapEventToShared } from './mappers/event';
import Event from './models/Event';
import { preparePendingDeletion, type PendingDeletionDraft } from './pendingDeletions';
import { markPending, markPendingDeletion, releasePending, releasePendingDeletion } from './pendingWrites';
import { eventKey, prepareCreateEvent, seriesBaseUid, serializeAlarms, serializeGeo, writeEvent } from './sync';
import { safeWrite } from './utils/safeTransaction';

const events = () => getDatabaseInstance().get<Event>('events');

const keyOf = (r: Event) => eventKey(r.accountId, r.calendarId, r.uid);

export { seriesBaseUid };

function seriesRows(accountId: string, baseUid: string): Promise<Event[]> {
  return events()
    .query(
      Q.where('account_id', accountId),
      Q.where('uid', Q.like(`${Q.sanitizeLikeString(baseUid)}%`)),
    )
    .fetch();
}

function applyPatch(row: Event, patch: Partial<CalendarEvent>): void {
  if (patch.summary !== undefined) row.summary = patch.summary;
  if (patch.dtstart !== undefined) row.start = patch.dtstart.getTime();
  if (patch.dtend !== undefined) row.end = patch.dtend.getTime();
  if (patch.allDay !== undefined) row.allDay = patch.allDay;
  if (patch.description !== undefined) row.description = patch.description ?? undefined;
  if (patch.location !== undefined) {
    row.location = patch.location ?? undefined;
    row.geo = patch.geo !== undefined ? serializeGeo(patch.geo) : undefined;
  } else if ('geo' in patch) {
    row.geo = serializeGeo(patch.geo);
  }
  if (patch.attendees !== undefined) row.attendees = JSON.stringify(patch.attendees);
  if (patch.calendarId !== undefined) row.calendarId = patch.calendarId;
  if (patch.color !== undefined) row.color = patch.color;
  if (patch.href !== undefined) row.href = patch.href;
  if ('alarms' in patch) {
    row.alarms = serializeAlarms(patch.alarms);
    row.alarmMinutes = patch.alarms?.[0] ?? undefined;
  }
  if (patch.transp !== undefined) row.transp = patch.transp;
  if (patch.status !== undefined) row.status = patch.status;
  if ('taskStatus' in patch) row.taskStatus = patch.taskStatus ?? undefined;
  if ('taskCompletedAt' in patch) row.taskCompletedAt = patch.taskCompletedAt?.getTime() ?? undefined;
  if ('taskPercent' in patch) row.taskPercent = patch.taskPercent ?? undefined;
}

export async function eventExists(
  accountId: string,
  calendarId: string,
  uid: string,
): Promise<boolean> {
  const count = await events()
    .query(
      Q.where('account_id', accountId),
      Q.where('calendar_id', calendarId),
      Q.where('uid', uid),
    )
    .fetchCount();
  return count > 0;
}

export async function insertEvents(
  list: CalendarEvent[],
  opts?: { trackPending?: boolean },
): Promise<string[]> {
  if (list.length === 0) return [];
  const db = getDatabaseInstance();
  const marked: string[] = [];
  await safeWrite(db, async () => {
    const uids = list.map((ev) => ev.uid);
    const existing = await events().query(Q.where('uid', Q.oneOf(uids))).fetch();
    const byKey = new Map(existing.map((r) => [keyOf(r), r]));
    const seen = new Set<string>();
    const ops = [];
    for (const ev of list) {
      const k = eventKey(ev.accountId, ev.calendarId, ev.uid);
      if (seen.has(k)) continue;
      seen.add(k);
      marked.push(k);
      const found = byKey.get(k);
      ops.push(
        found
          ? found.prepareUpdate((r: Event) => writeEvent(r, ev))
          : prepareCreateEvent(events(), ev),
      );
    }
    if (opts?.trackPending !== false) markPending(marked);
    await db.batch(ops);
  }, 15000, 'insertEvents');
  return marked;
}

export async function patchByUid(
  accountId: string,
  uid: string,
  patch: Partial<CalendarEvent>,
): Promise<string[]> {
  const db = getDatabaseInstance();
  const marked: string[] = [];
  await safeWrite(db, async () => {
    const rows = await events()
      .query(Q.where('account_id', accountId), Q.where('uid', uid))
      .fetch();
    for (const r of rows) marked.push(keyOf(r));
    if (patch.calendarId !== undefined) marked.push(eventKey(accountId, patch.calendarId, uid));
    if (marked.length > 0) markPending(marked);
    await db.batch(rows.map((r) => r.prepareUpdate((row: Event) => applyPatch(row, patch))));
  }, 15000, 'patchByUid');
  return marked;
}

export async function shiftSeriesDates(
  accountId: string,
  baseUid: string,
  deltaStartMs: number,
  deltaEndMs: number,
  patch: Omit<Partial<CalendarEvent>, 'dtstart' | 'dtend'>,
): Promise<string[]> {
  const db = getDatabaseInstance();
  const marked: string[] = [];
  await safeWrite(db, async () => {
    const rows = await seriesRows(accountId, baseUid);
    const target = rows.filter((r) => seriesBaseUid(r.uid) === baseUid);
    for (const r of target) marked.push(keyOf(r));
    if (marked.length > 0) markPending(marked);
    await db.batch(
      target.map((r) =>
        r.prepareUpdate((row: Event) => {
          applyPatch(row, patch);
          row.start = row.start + deltaStartMs;
          row.end = row.end + deltaEndMs;
        })
      )
    );
  }, 15000, 'shiftSeriesDates');
  return marked;
}

export async function snapshotByBase(accountId: string, baseUid: string): Promise<CalendarEvent[]> {
  const rows = await seriesRows(accountId, baseUid);
  return rows.filter((r) => seriesBaseUid(r.uid) === baseUid).map(mapEventToShared);
}

export interface RemoveWhereWithJournalResult {
  removed: CalendarEvent[];
  journalId?: string;
}

async function removeWhereInternal(
  accountId: string,
  predicate: (e: CalendarEvent) => boolean,
  opts?: { trackPending?: boolean },
  journal?: PendingDeletionDraft,
): Promise<RemoveWhereWithJournalResult> {
  const db = getDatabaseInstance();
  let removed: CalendarEvent[] = [];
  let journalId: string | undefined;
  let journalIntent: { id: string; intent: PendingDeletionDraft & { eventKeys: string[] } } | undefined;
  await safeWrite(db, async () => {
    const rows = await events().query(Q.where('account_id', accountId)).fetch();
    const target = rows.filter((r) => predicate(mapEventToShared(r)));
    removed = target.map(mapEventToShared);
    const track = opts?.trackPending !== false;
    const keys = target.map(keyOf);
    if (track) markPending(keys);
    try {
      const ops: Model[] = target.map((r) => r.prepareMarkAsDeleted());
      if (journal) {
        const journalRow = preparePendingDeletion(journal, keys);
        journalId = journalRow.id;
        journalIntent = { id: journalRow.id, intent: { ...journal, eventKeys: keys } };
        // La garde est posée avant le batch : dès que la row est lisible, un
        // replay réseau peut la voir. Si le batch échoue, le catch rollback ce
        // marqueur en même temps que les clés pending.
        markPendingDeletion(journalIntent.id, journalIntent.intent);
        ops.push(journalRow);
      }
      await db.batch(ops);
    } catch (error) {
      // Batch rejeté : rien n'a été supprimé — les clés ne doivent pas rester
      // marquées, sinon la synchro ignorerait ces événements survivants
      // indéfiniment (plus jamais mis à jour ni re-téléchargés).
      if (track) releasePending(keys);
      if (journalIntent) releasePendingDeletion(journalIntent.id);
      throw error;
    }
  }, 15000, 'removeWhere');
  return { removed, journalId };
}

export async function removeWhere(
  accountId: string,
  predicate: (e: CalendarEvent) => boolean,
  opts?: { trackPending?: boolean },
): Promise<CalendarEvent[]> {
  const result = await removeWhereInternal(accountId, predicate, opts);
  return result.removed;
}

export async function removeWhereWithDeletionJournal(
  accountId: string,
  predicate: (e: CalendarEvent) => boolean,
  journal: PendingDeletionDraft,
  opts?: { trackPending?: boolean },
): Promise<RemoveWhereWithJournalResult> {
  return removeWhereInternal(accountId, predicate, opts, journal);
}

export async function restoreSeries(
  accountId: string,
  baseUid: string,
  snapshot: CalendarEvent[],
): Promise<void> {
  const db = getDatabaseInstance();
  await safeWrite(db, async () => {
    const rows = await seriesRows(accountId, baseUid);
    const baseRows = rows.filter((r) => seriesBaseUid(r.uid) === baseUid);
    const byKey = new Map(baseRows.map((r) => [keyOf(r), r]));
    const snapKeys = new Set(snapshot.map((ev) => eventKey(ev.accountId, ev.calendarId, ev.uid)));

    const ops = [
      ...snapshot.map((ev) => {
        const found = byKey.get(eventKey(ev.accountId, ev.calendarId, ev.uid));
        return found
          ? found.prepareUpdate((r: Event) => writeEvent(r, ev))
          : prepareCreateEvent(events(), ev);
      }),
      ...baseRows.filter((r) => !snapKeys.has(keyOf(r))).map((r) => r.prepareMarkAsDeleted()),
    ];
    await db.batch(ops);
  }, 15000, 'restoreSeries');
}
