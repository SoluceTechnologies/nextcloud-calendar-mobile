import ICAL from 'ical.js';
import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';

import { extractExtraVeventLines, parseIcsItem, parseIcsToJcal } from '@/utils/caldav-parse';
import { parseRrule } from '@/features/calendar/utils/parseRrule';
import type { InitialValues } from '@/features/event/components/EventForm';
import type { CalendarEvent } from '@/types';

const IMPORT_META = { calendarId: 'import', accountId: 'import', color: '#1976d2' };

export class IcsImportError extends Error {
  code: 'tooLarge' | 'read';
  constructor(message: string, code: 'tooLarge' | 'read' = 'read') {
    super(message);
    this.code = code;
  }
}

// Any app can push an .ics through the VIEW/SEND intent filters — the file
// is hostile input. Cap the size BEFORE buffering it: reading unbounded
// content into memory lets a multi-GB "calendar" crash the app. 10 MiB is
// generous for legitimate calendar exports (years of events fit in a few
// hundred KiB); inline binary attachments are not imported anyway.
export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

export async function readIcsUri(uri: string): Promise<string> {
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
    // Fast path: reject on metadata when the filesystem knows the size —
    // but never trust its absence, so the read itself is also bounded to
    // MAX+1 bytes and anything larger is rejected after the truncated read.
    try {
      const info = await FileSystem.getInfoAsync(sourceUri);
      if (info.exists && typeof info.size === 'number' && info.size > MAX_IMPORT_BYTES) {
        throw new IcsImportError(`File exceeds the ${MAX_IMPORT_BYTES}-byte import limit`, 'tooLarge');
      }
    } catch (error) {
      if (error instanceof IcsImportError) throw error;
      // metadata unavailable — the bounded read below still enforces the cap
    }
    const content = await FileSystem.readAsStringAsync(sourceUri, {
      encoding: 'utf8',
      length: MAX_IMPORT_BYTES + 1,
    });
    if (content.length > MAX_IMPORT_BYTES) {
      throw new IcsImportError(`File exceeds the ${MAX_IMPORT_BYTES}-byte import limit`, 'tooLarge');
    }
    return content;
  } catch (error) {
    if (error instanceof IcsImportError) throw error;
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

export function extractOrganizerName(ics: string, uid: string): string | undefined {
  try {
    const comp = new ICAL.Component(parseIcsToJcal(ics));
    const vevent = comp
      .getAllSubcomponents('vevent')
      .find((v: ICAL.Component) => {
        if (v.getFirstPropertyValue('recurrence-id')) return false;
        return v.getFirstPropertyValue('uid') === uid;
      });
    if (!vevent) return undefined;
    const organizer = vevent.getFirstProperty('organizer');
    if (!organizer) return undefined;
    const cn = organizer.getParameter('cn') as string | undefined;
    return cn?.trim() || undefined;
  } catch {
    return undefined;
  }
}

export function eventToFormValues(
  event: CalendarEvent,
  originalIcs: string,
): InitialValues & { uid: string; extraLines: string[] } {
  const rrule = parseRrule(event.rrule);
  const extraLines = extractExtraVeventLines(originalIcs, event.uid);
  if (event.rrule && !rrule) extraLines.unshift(event.rrule);
  return {
    summary: event.summary,
    allDay: event.allDay,
    dtstart: event.dtstart,
    dtend: event.dtend,
    description: event.description,
    location: event.location,
    attendees: [...event.attendees],
    rrule,
    alarms: event.alarms,
    uid: event.uid,
    extraLines,
  };
}
