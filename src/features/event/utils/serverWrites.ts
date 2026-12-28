import { restoreSeries, snapshotSeries } from '@/database/eventWrites';
import { releasePending } from '@/database/pendingWrites';
import { deleteEvent, fetchEventResource, updateEvent } from '@/services/nextcloud/caldav';
import { HttpError } from '@/services/shared/errors';
import type { Account, CalendarEvent } from '@/types';

const lastWriteByHref = new Map<string, Promise<unknown>>();

export function afterPreviousWrite<T>(href: string, write: () => Promise<T>): Promise<T> {
  const previous = lastWriteByHref.get(href) ?? Promise.resolve();
  const current = previous.then(write, write);
  lastWriteByHref.set(href, current);
  const forget = () => {
    if (lastWriteByHref.get(href) === current) lastWriteByHref.delete(href);
  };
  current.then(forget, forget);
  return current;
}

export async function editServerCopy(
  account: Account,
  href: string,
  edit: (ics: string) => string | null | undefined,
): Promise<void> {
  for (let retried = false; ; retried = true) {
    const { ics, etag } = await fetchEventResource(account, href);
    const edited = edit(ics);
    if (edited === undefined) throw new HttpError(412, 'editServerCopy');
    try {
      if (edited === null) await deleteEvent(account, href);
      else await updateEvent(account, href, edited, etag);
      return;
    } catch (error) {
      if (retried || !(error instanceof HttpError) || error.status !== 412) throw error;
    }
  }
}

interface PendingSeries {
  confirmed: Promise<CalendarEvent[]>;
  writes: number;
}

const pendingSeriesByHref = new Map<string, PendingSeries>();

export async function writeOptimistically<T>(
  event: CalendarEvent,
  applyLocally: () => Promise<string[]>,
  write: () => Promise<T>,
): Promise<T> {
  const series = pendingSeriesByHref.get(event.href) ?? { confirmed: snapshotSeries(event), writes: 0 };
  pendingSeriesByHref.set(event.href, series);
  series.writes++;
  let marked: string[] = [];
  try {
    await series.confirmed;
    marked = await applyLocally();
    const applied = await snapshotSeries(event);
    const result = await afterPreviousWrite(event.href, write);
    series.confirmed = Promise.resolve(applied);
    return result;
  } catch (error) {
    if (series.writes === 1) await restoreSeries(event, await series.confirmed);
    throw error;
  } finally {
    if (--series.writes === 0) pendingSeriesByHref.delete(event.href);
    releasePending(marked);
  }
}
