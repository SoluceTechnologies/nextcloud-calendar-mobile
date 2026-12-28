import { Q } from '@nozbe/watermelondb';

import type { CalendarEvent } from '@/types';

import { getDatabaseInstance } from './DatabaseProvider';
import { mapEventToShared } from './mappers/event';
import Event from './models/Event';
import { markPending } from './pendingWrites';
import { eventKey, prepareCreateEvent, seriesBaseUid, serializeAlarms, serializeGeo, writeEvent } from './sync';
import { safeWrite } from './utils/safeTransaction';

const events = () => getDatabaseInstance().get<Event>('events');

const keyOf = (r: Event) => eventKey(r.accountId, r.calendarId, r.uid);

export { seriesBaseUid };

export type EventRef = Pick<CalendarEvent, 'accountId' | 'calendarId' | 'uid'>;

async function seriesRows({ accountId, calendarId, uid }: EventRef): Promise<Event[]> {
  const baseUid = seriesBaseUid(uid);
  const rows = await events()
    .query(
      Q.where('account_id', accountId),
      Q.where('calendar_id', calendarId),
      Q.where('uid', Q.like(`${Q.sanitizeLikeString(baseUid)}%`)),
    )
    .fetch();
  return rows.filter((row) => seriesBaseUid(row.uid) === baseUid);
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

export async function patchSeries(
  series: EventRef,
  patchOf: (event: CalendarEvent) => Partial<CalendarEvent> | undefined,
): Promise<string[]> {
  const db = getDatabaseInstance();
  const marked: string[] = [];
  await safeWrite(db, async () => {
    const ops = [];
    for (const row of await seriesRows(series)) {
      const patch = patchOf(mapEventToShared(row));
      if (!patch) continue;
      marked.push(keyOf(row));
      ops.push(row.prepareUpdate((record: Event) => applyPatch(record, patch)));
    }
    markPending(marked);
    await db.batch(ops);
  }, 15000, 'patchSeries');
  return marked;
}

export function patchEvent(event: EventRef, patch: Partial<CalendarEvent>): Promise<string[]> {
  return patchSeries(event, ({ uid }) => (uid === event.uid ? patch : undefined));
}

export async function snapshotSeries(series: EventRef): Promise<CalendarEvent[]> {
  return (await seriesRows(series)).map(mapEventToShared);
}

export async function removeFromSeries(
  series: EventRef,
  predicate: (event: CalendarEvent) => boolean = () => true,
): Promise<string[]> {
  const db = getDatabaseInstance();
  let marked: string[] = [];
  await safeWrite(db, async () => {
    const target = (await seriesRows(series)).filter((row) => predicate(mapEventToShared(row)));
    marked = target.map(keyOf);
    markPending(marked);
    await db.batch(target.map((r) => r.prepareDestroyPermanently()));
  }, 15000, 'removeFromSeries');
  return marked;
}

export async function restoreSeries(
  series: EventRef,
  snapshot: CalendarEvent[],
): Promise<void> {
  const db = getDatabaseInstance();
  await safeWrite(db, async () => {
    const baseRows = await seriesRows(series);
    const byKey = new Map(baseRows.map((r) => [keyOf(r), r]));
    const snapKeys = new Set(snapshot.map((ev) => eventKey(ev.accountId, ev.calendarId, ev.uid)));

    const ops = [
      ...snapshot.map((ev) => {
        const found = byKey.get(eventKey(ev.accountId, ev.calendarId, ev.uid));
        return found
          ? found.prepareUpdate((r: Event) => writeEvent(r, ev))
          : prepareCreateEvent(events(), ev);
      }),
      ...baseRows.filter((r) => !snapKeys.has(keyOf(r))).map((r) => r.prepareDestroyPermanently()),
    ];
    await db.batch(ops);
  }, 15000, 'restoreSeries');
}
