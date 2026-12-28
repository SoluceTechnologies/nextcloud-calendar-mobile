import ICAL from 'ical.js';
import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';

import { parseIcsItem, parseIcsToJcal } from '@/utils/caldav-parse';
import { parseRrule } from '@/features/calendar/utils/parseRrule';
import type { InitialValues } from '@/features/event/components/EventForm';
import type { CalendarEvent } from '@/types';

const IMPORT_META = { calendarId: 'import', accountId: 'import', color: '#1976d2' };

export class IcsImportError extends Error {}

export async function readIcsUri(uri: string): Promise<string> {
  const isContentUri = uri.startsWith('content://');
  const isFileUri = uri.startsWith('file://');
  if (!isContentUri && !isFileUri) {
    throw new IcsImportError('Unsupported import URI scheme');
  }
  if (isFileUri && !/\.ics(\?|#|$)/i.test(uri)) {
    throw new IcsImportError('Only .ics files can be imported');
  }

  const cacheFile = `${FileSystem.cacheDirectory ?? ''}ics_import_${Date.now()}.ics`;
  if (!FileSystem.cacheDirectory) {
    throw new IcsImportError('No cache directory available');
  }

  let sourceUri = uri;
  if (uri.startsWith('content://')) {
    try {
      await FileSystem.copyAsync({ from: uri, to: cacheFile });
      sourceUri = cacheFile;
    } catch (error) {
      throw new IcsImportError(
        `Cannot read content URI: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  try {
    return await FileSystem.readAsStringAsync(sourceUri, { encoding: 'utf8' });
  } catch (error) {
    throw new IcsImportError(
      `Cannot read .ics file: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    if (sourceUri === cacheFile) {
      try {
        await FileSystem.deleteAsync(cacheFile);
      } catch {
      }
    }
  }
}

export function sanitizeIcs(ics: string): string {
  return ics
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?|\n/g, '\r\n')
    .trim();
}

export function parseIcsToEvents(ics: string): CalendarEvent[] {
  const parsed = parseIcsItem(
    { ics, href: 'import.ics' },
    IMPORT_META,
    undefined,
    undefined,
  );
  return parsed.filter((event) => !event.isTask);
}

export function assignMissingUids(ics: string, createUid: () => string = Crypto.randomUUID): string {
  const calendar = new ICAL.Component(parseIcsToJcal(ics));
  const eventsWithoutUid = calendar
    .getAllSubcomponents('vevent')
    .filter((vevent: ICAL.Component) => !vevent.getFirstPropertyValue('uid'));
  if (eventsWithoutUid.length === 0) return ics;
  for (const vevent of eventsWithoutUid) vevent.addPropertyWithValue('uid', createUid());
  return calendar.toString();
}

export function detachLoneOccurrences(ics: string): string {
  const calendar = new ICAL.Component(parseIcsToJcal(ics));
  const vevents = calendar.getAllSubcomponents('vevent');
  const seriesUids = new Set(
    vevents.filter((vevent) => !vevent.hasProperty('recurrence-id')).map((vevent) => vevent.getFirstPropertyValue('uid')),
  );
  const lone = vevents.filter((vevent) => !seriesUids.has(vevent.getFirstPropertyValue('uid')));
  if (lone.length === 0) return ics;
  for (const vevent of lone) {
    const slot = String(vevent.getFirstPropertyValue('recurrence-id')).replace(/[-:]/g, '');
    vevent.updatePropertyWithValue('uid', `${vevent.getFirstPropertyValue('uid')}-${slot}`);
    vevent.removeAllProperties('recurrence-id');
  }
  return calendar.toString();
}

export async function uploadIcsEvents(
  uids: string[],
  uploadOne: (uid: string) => Promise<void>,
): Promise<number> {
  let failedCount = 0;
  for (const uid of uids) {
    try {
      await uploadOne(uid);
    } catch {
      failedCount += 1;
    }
  }
  return failedCount;
}

export function splitIcsByUid(ics: string): Map<string, string> {
  const source = new ICAL.Component(parseIcsToJcal(ics));
  const timezones = source.getAllSubcomponents('vtimezone');
  const groups = new Map<string, ICAL.Component[]>();
  for (const vevent of source.getAllSubcomponents('vevent')) {
    const uid = vevent.getFirstPropertyValue('uid') as string | null;
    if (!uid) continue;
    groups.set(uid, [...(groups.get(uid) ?? []), vevent]);
  }
  const result = new Map<string, string>();
  for (const [uid, vevents] of groups) {
    const calendar = new ICAL.Component('vcalendar');
    calendar.addPropertyWithValue('version', '2.0');
    calendar.addPropertyWithValue('prodid', source.getFirstPropertyValue('prodid') ?? '-//Nextcloud Calendar Mobile//EN');
    for (const timezone of timezones) calendar.addSubcomponent(new ICAL.Component(timezone.toJSON()));
    for (const vevent of vevents) calendar.addSubcomponent(new ICAL.Component(vevent.toJSON()));
    result.set(uid, calendar.toString());
  }
  return result;
}

export function eventToFormValues(event: CalendarEvent, originalIcs: string): InitialValues {
  return {
    summary: event.summary,
    allDay: event.allDay,
    dtstart: event.dtstart,
    dtend: event.dtend,
    description: event.description,
    location: event.location,
    attendees: [...event.attendees],
    rrule: parseRrule(event.rrule),
    hasUnreadableRule: !!event.rrule && !parseRrule(event.rrule),
    alarms: event.alarms,
    transp: event.transp,
    status: event.status,
    uid: event.uid,
    imported: { ics: splitIcsByUid(originalIcs).get(event.uid) ?? originalIcs, event },
  };
}
