import ICAL from 'ical.js';
import { processColor } from 'react-native';
import type { CalendarEvent, Attendee, EventAttachment, EventStatus, EventTransp } from '@/types';
import { taskIsCompleted } from '@/utils/vtodo';
import { yieldToUI } from '@/utils/scheduling';
import { getTimezoneOffsetMinutes, isValidTimeZone, zonedWallTimeToUtc } from '@/utils/timezone';
import { NO_ALARM_PROP, triggerToMinutes } from '@/features/notifications/alerts';

interface ParseCalMeta {
  calendarId: string;
  accountId: string;
  color: string;
}

const TALK_URL_PATTERN = /\/call\//;

const MAX_OCCURRENCES = 1000;
// Hard bound on iterator steps, independent of emitted occurrences: an
// unbounded RRULE whose instances are all filtered out (excluded, overridden,
// or before the range) would otherwise loop forever on the JS thread —
// e.g. FREQ=MINUTELY starting decades ago (~13M iterations to reach today).
const MAX_ITERATIONS = 50_000;

const DEFAULT_TODO_DURATION_MS = 15 * 60 * 1000;

function alarmTriggerMinutes(vevent: ICAL.Component, alarm: ICAL.Component): number | undefined {
  const trigger = alarm.getFirstProperty('trigger');
  if (!trigger) return undefined;

  const value = trigger.getFirstValue();

  if (value instanceof ICAL.Duration) {
    return -Math.round(value.toSeconds() / 60);
  }

  if (value instanceof ICAL.Time) {
    const start = vevent.getFirstPropertyValue('dtstart');
    if (start instanceof ICAL.Time) {
      return Math.round((start.toJSDate().getTime() - value.toJSDate().getTime()) / 60_000);
    }
  }

  const minutes = triggerToMinutes(trigger.toICALString().replace(/^TRIGGER[^:]*:/i, ''));
  return minutes ?? undefined;
}

export function alarmMinutesList(vevent: ICAL.Component): number[] | undefined {
  if (vevent.getFirstProperty(NO_ALARM_PROP.toLowerCase())) return [];

  const alarms = vevent.getAllSubcomponents('valarm');
  if (alarms.length === 0) return undefined;

  const minutes = alarms
    .map((alarm) => alarmTriggerMinutes(vevent, alarm))
    .filter((m): m is number => m !== undefined);
  if (minutes.length === 0) return undefined;

  return [...new Set(minutes)].sort((a, b) => b - a);
}

const KNOWN_ATTENDEE_PARAMS = new Set([
  'cn', 'cutype', 'member', 'role', 'partstat', 'rsvp', 'delegated-to', 'delegated-from',
  'sent-by', 'schedule-agent', 'schedule-status', 'schedule-force-send',
]);

function paramString(prop: ICAL.Property, name: string): string | undefined {
  const value = prop.getParameter(name) as string | string[] | undefined;
  return typeof value === 'string' ? value : undefined;
}

function paramList(prop: ICAL.Property, name: string): string[] | undefined {
  const value = prop.getParameter(name) as string | string[] | undefined;
  if (Array.isArray(value)) return value.length ? value.map(String) : undefined;
  return typeof value === 'string' ? [value] : undefined;
}

function readAttendees(props: ICAL.Property[]): Attendee[] {
  const seen = new Set<string>();
  const attendees: Attendee[] = [];
  for (const prop of props) {
    const value = (prop.getFirstValue() as string) ?? '';
    const email = value.replace(/^mailto:/i, '');
    const key = email.toLowerCase();
    if (email && seen.has(key)) continue;
    if (email) seen.add(key);
    const jcalParams = (prop.toJSON()[1] ?? {}) as Record<string, string | string[]>;
    const extraParams = Object.fromEntries(
      Object.entries(jcalParams).filter(([name]) => !KNOWN_ATTENDEE_PARAMS.has(name)),
    );
    const rsvp = paramString(prop, 'rsvp');
    attendees.push({
      email,
      displayName: paramString(prop, 'cn'),
      partstat: paramString(prop, 'partstat')?.toLowerCase(),
      role: paramString(prop, 'role'),
      rsvp: rsvp === undefined ? undefined : rsvp.toUpperCase() === 'TRUE',
      cutype: paramString(prop, 'cutype'),
      member: paramList(prop, 'member'),
      delegatedTo: paramList(prop, 'delegated-to'),
      delegatedFrom: paramList(prop, 'delegated-from'),
      sentBy: paramString(prop, 'sent-by'),
      scheduleAgent: paramString(prop, 'schedule-agent'),
      scheduleStatus: paramString(prop, 'schedule-status'),
      scheduleForceSend: paramString(prop, 'schedule-force-send'),
      ...(Object.keys(extraParams).length ? { extraParams } : {}),
    });
  }
  return attendees;
}

function filenameFromUri(uri: string): string | undefined {
  const segment = uri.split(/[?#]/, 1)[0].split('/').filter(Boolean).pop();
  if (!segment) return undefined;
  try {
    return decodeURIComponent(segment) || undefined;
  } catch {
    return segment;
  }
}

function base64DecodedSize(b64: string): number {
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor(b64.length * 3 / 4) - padding);
}

export function base64Fingerprint(b64: string): string {
  return `${b64.length}:${b64.slice(0, 64)}${b64.slice(-64)}`;
}

function attachSize(prop: ICAL.Property, base64?: string): number | undefined {
  const raw = prop.getParameter('size');
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (Number.isFinite(n) && n > 0) return n;
  if (base64) return base64DecodedSize(base64) || undefined;
  return undefined;
}

export function readAttachments(props: ICAL.Property[]): EventAttachment[] {
  const seen = new Set<string>();
  const out: EventAttachment[] = [];
  for (const prop of props) {
    const value = prop.getFirstValue();
    const fmttype = (prop.getParameter('fmttype') as string) ?? undefined;
    let filename =
      ((prop.getParameter('filename') ?? prop.getParameter('x-filename')) as string) ?? undefined;
    if (value instanceof ICAL.Binary) {
      const base64 = String(value);
      if (!base64) continue;
      if (seen.has(base64)) continue;
      seen.add(base64);
      out.push({ base64, fmttype, filename, size: attachSize(prop, base64) });
    } else if (typeof value === 'string' && value) {
      if (seen.has(value)) continue;
      seen.add(value);
      filename = filename ?? filenameFromUri(value);
      out.push({ uri: value, fmttype, filename, size: attachSize(prop) });
    }
  }
  return out;
}

const MAX_STORED_ATTACHMENT_BYTES = 64 * 1024;

function stripInlineContent(att: EventAttachment, force = false): EventAttachment {
  if (!att.base64) return att;
  if (!force && base64DecodedSize(att.base64) <= MAX_STORED_ATTACHMENT_BYTES) return att;
  return {
    ...att,
    base64: undefined,
    inline: true,
    digest: base64Fingerprint(att.base64),
  };
}

export function extractEventAttachments(ics: string): EventAttachment[] {
  try {
    const comp = new ICAL.Component(parseIcsToJcal(ics));
    const out: EventAttachment[] = [];
    for (const name of ['vevent', 'vtodo']) {
      for (const sub of comp.getAllSubcomponents(name)) {
        out.push(...readAttachments(sub.getAllProperties('attach')));
      }
    }
    return out;
  } catch {
    return [];
  }
}

function organizerEmailOf(vevent: ICAL.Component): string | undefined {
  const prop = vevent.getFirstProperty('organizer');
  return prop ? (prop.getFirstValue() as string).replace(/^mailto:/i, '') : undefined;
}

function coordPairOf(raw: string): { lat: number; lon: number } | undefined {
  const m = /(-?\d{1,3}(?:\.\d+)?)\s*[;,]\s*(-?\d{1,3}(?:\.\d+)?)/.exec(raw);
  if (!m) return undefined;
  const lat = parseFloat(m[1]);
  const lon = parseFloat(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return undefined;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return undefined;
  return { lat, lon };
}

function appleLocationTitle(vevent: ICAL.Component): string | undefined {
  const prop = vevent.getFirstProperty('x-apple-structured-location');
  const title = prop?.getParameter('x-title');
  return typeof title === 'string' && title ? title : undefined;
}

function geoOf(vevent: ICAL.Component): { lat: number; lon: number } | undefined {
  const geo = vevent.getFirstPropertyValue('geo');
  if (Array.isArray(geo)) {
    const lat = Number(geo[0]);
    const lon = Number(geo[1]);
    if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
      return { lat, lon };
    }
  } else if (typeof geo === 'string') {
    const coords = coordPairOf(geo);
    if (coords) return coords;
  }
  const apple = vevent.getFirstProperty('x-apple-structured-location');
  if (apple) {
    const value = String(apple.getFirstValue() ?? '');
    return coordPairOf(value);
  }
  return undefined;
}

type OverridableFields = Pick<
  CalendarEvent,
  'summary' | 'description' | 'location' | 'talkUrl' | 'attendees' | 'organizerEmail' | 'alarms' | 'transp' | 'status' | 'eventColor' | 'geo' | 'attachments'
>;

const EVENT_TRANSP_VALUES: readonly EventTransp[] = ['opaque', 'transparent'];
const EVENT_STATUS_VALUES: readonly EventStatus[] = ['confirmed', 'tentative', 'cancelled'];

function enumProp<T extends string>(
  vevent: ICAL.Component,
  name: string,
  allowed: readonly T[],
): T | undefined {
  const raw = vevent.getFirstPropertyValue(name);
  if (typeof raw !== 'string') return undefined;
  const value = raw.toLowerCase() as T;
  return allowed.includes(value) ? value : undefined;
}

function colorProp(component: ICAL.Component): string | undefined {
  const raw = component.getFirstPropertyValue('color');
  if (typeof raw !== 'string') return undefined;
  const argb = processColor(raw.trim().toLowerCase());
  return typeof argb === 'number' ? `#${((argb >>> 0) & 0xffffff).toString(16).padStart(6, '0')}` : undefined;
}

function exceptionFields(vevent: ICAL.Component): Partial<OverridableFields> {
  const fields: Partial<OverridableFields> = {};

  const summary = vevent.getFirstPropertyValue('summary');
  if (typeof summary === 'string') fields.summary = summary;

  const description = vevent.getFirstPropertyValue('description');
  if (typeof description === 'string') fields.description = description;

  const location = vevent.getFirstPropertyValue('location');
  if (typeof location === 'string') {
    fields.location = location;
    fields.talkUrl = TALK_URL_PATTERN.test(location) ? location : undefined;
  } else if (vevent.getFirstProperty('x-apple-structured-location')) {
    const title = appleLocationTitle(vevent);
    if (title) fields.location = title;
  }

  const attendeeProps = vevent.getAllProperties('attendee');
  if (attendeeProps.length) fields.attendees = readAttendees(attendeeProps);

  if (vevent.getFirstProperty('organizer')) fields.organizerEmail = organizerEmailOf(vevent);

  if (vevent.getFirstProperty('geo') || vevent.getFirstProperty('x-apple-structured-location')) {
    fields.geo = geoOf(vevent);
  }

  const alarms = alarmMinutesList(vevent);
  if (alarms !== undefined) fields.alarms = alarms;

  const transp = enumProp(vevent, 'transp', EVENT_TRANSP_VALUES);
  if (transp) fields.transp = transp;

  const status = enumProp(vevent, 'status', EVENT_STATUS_VALUES);
  if (status) fields.status = status;

  const eventColor = colorProp(vevent);
  if (eventColor) fields.eventColor = eventColor;

  const attachProps = vevent.getAllProperties('attach');
  if (attachProps.length) fields.attachments = readAttachments(attachProps);

  return fields;
}

function eventTzid(vevent: ICAL.Component): string | undefined {
  const raw = vevent.getFirstProperty('dtstart')?.getParameter('tzid');
  if (typeof raw !== 'string' || !raw) return undefined;
  if (isValidTimeZone(raw)) return raw;
  console.warn(`[caldav-parse] unresolvable TZID "${raw}", falling back to ical.js`);
  return undefined;
}

function occurrenceTzid(item: ICAL.Event | undefined, fallback: string | undefined): string | undefined {
  const comp = item?.component;
  if (!comp || !comp.getFirstProperty('dtstart')?.getParameter('tzid')) return fallback;
  return eventTzid(comp);
}

export function resolveInstant(t: ICAL.Time, tzid: string | undefined, isEnd = false): Date {
  if (t.isDate) {
    return isEnd
      ? new Date(t.year, t.month - 1, t.day - 1)
      : new Date(t.year, t.month - 1, t.day);
  }
  if (tzid) {
    return zonedWallTimeToUtc(t.year, t.month, t.day, t.hour, t.minute, t.second, tzid);
  }
  return t.toJSDate();
}

export function wallTimeIn(tzid: string, instant: Date): ICAL.Time {
  const shifted = new Date(instant.getTime() + getTimezoneOffsetMinutes(tzid, instant) * 60_000);
  const wall = ICAL.Time.fromJSDate(shifted, true);
  wall.zone = ICAL.Timezone.localTimezone;
  return wall;
}

export function alignUntilWithStart(rule: ICAL.Recur, start: ICAL.Time, tzid: string | undefined): void {
  const { until } = rule;
  if (!until || until.isDate || until.zone !== ICAL.Timezone.utcTimezone || start.zone !== ICAL.Timezone.localTimezone) return;
  const instant = until.toJSDate();
  rule.until = tzid ? wallTimeIn(tzid, instant) : ICAL.Time.fromJSDate(instant, false);
}

function excludedInstants(vevent: ICAL.Component, fallbackTzid: string | undefined): Set<number> {
  const excluded = new Set<number>();
  for (const prop of vevent.getAllProperties('exdate')) {
    const raw = prop.getParameter('tzid');
    const propTzid = typeof raw === 'string' && isValidTimeZone(raw) ? raw : undefined;
    for (const value of prop.getValues()) {
      if (!(value instanceof ICAL.Time)) continue;
      const zone = value.zone === ICAL.Timezone.utcTimezone ? undefined : propTzid ?? fallbackTzid;
      excluded.add(resolveInstant(value, zone).getTime());
    }
  }
  return excluded;
}

function repairIcsFolding(ics: string): string {
  const isPropertyStart = (line: string) =>
    /^(BEGIN|END):/i.test(line) || /^[A-Za-z][A-Za-z0-9-]*[;:]/.test(line);

  const out: string[] = [];
  for (const line of ics.split(/\r\n|\r|\n/)) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && out.length) {
      out[out.length - 1] += line.slice(1);
    } else if (out.length && !isPropertyStart(line)) {
      out[out.length - 1] += line;
    } else {
      out.push(line);
    }
  }
  return out.join('\r\n');
}

export function parseIcsToJcal(ics: string): ReturnType<typeof ICAL.parse> {
  try {
    return ICAL.parse(ics);
  } catch {
    return ICAL.parse(repairIcsFolding(ics));
  }
}

function propTime(prop: ICAL.Property | null | undefined):
  { time: ICAL.Time; tzid?: string } | undefined {
  const value = prop?.getFirstValue();
  if (!(value instanceof ICAL.Time)) return undefined;
  const rawTz = prop?.getParameter('tzid');
  const tzid = typeof rawTz === 'string' && rawTz && isValidTimeZone(rawTz) ? rawTz : undefined;
  return { time: value, tzid };
}

function endTzidOf(vevent: ICAL.Component, startTzid: string | undefined): string | undefined {
  const end = propTime(vevent.getFirstProperty('dtend'));
  if (!end) return startTzid;
  return end.tzid ?? (end.time.zone === ICAL.Timezone.utcTimezone ? undefined : startTzid);
}

function parseVtodo(
  vtodo: ICAL.Component,
  meta: ParseCalMeta,
  href: string,
): CalendarEvent | undefined {
  const uid = vtodo.getFirstPropertyValue('uid') as string | null;
  if (!uid) return undefined;

  const start = propTime(vtodo.getFirstProperty('dtstart'));
  const due = propTime(vtodo.getFirstProperty('due'));
  const anchor = start ?? due;
  if (!anchor) return undefined;

  const allDay = anchor.time.isDate;
  const dtstart = resolveInstant(anchor.time, anchor.tzid);

  let dtend: Date;
  if (start && due) {
    dtend = resolveInstant(due.time, due.tzid, allDay);
  } else if (allDay) {
    dtend = dtstart;
  } else {
    dtend = new Date(dtstart.getTime() + DEFAULT_TODO_DURATION_MS);
  }
  if (dtend.getTime() < dtstart.getTime()) {
    dtend = dtstart;
  }
  if (!allDay && dtend.getTime() <= dtstart.getTime()) {
    dtend = new Date(dtstart.getTime() + DEFAULT_TODO_DURATION_MS);
  }

  const rruleProp = vtodo.getFirstProperty('rrule');
  const statusRaw = vtodo.getFirstPropertyValue('status');
  const taskStatus = typeof statusRaw === 'string' ? statusRaw.toUpperCase() : undefined;

  const percentRaw = vtodo.getFirstPropertyValue('percent-complete');
  const percentNum = percentRaw == null ? NaN : Number(percentRaw);
  const taskPercent = Number.isFinite(percentNum) ? percentNum : undefined;

  const completedProp = propTime(vtodo.getFirstProperty('completed'));
  const taskCompletedAt = completedProp
    ? resolveInstant(completedProp.time, completedProp.tzid)
    : undefined;

  return {
    uid,
    href,
    calendarId: meta.calendarId,
    accountId: meta.accountId,
    summary: (vtodo.getFirstPropertyValue('summary') as string) ?? '',
    description: (vtodo.getFirstPropertyValue('description') as string) ?? undefined,
    location: (vtodo.getFirstPropertyValue('location') as string) ?? undefined,
    geo: geoOf(vtodo),
    dtstart,
    dtend,
    allDay,
    color: meta.color,
    attendees: [],
    isRecurring: !!rruleProp,
    rrule: rruleProp ? rruleProp.toICALString() : undefined,
    alarms: alarmMinutesList(vtodo),
    isTask: true,
    taskStatus,
    taskCompletedAt,
    taskPercent,
    taskCompleted: taskIsCompleted(taskStatus, taskCompletedAt, taskPercent),
    attachments: readAttachments(vtodo.getAllProperties('attach')).map((a) =>
      stripInlineContent(a),
    ),
  };
}

const EXPANSION_CHECKPOINT_MS = 8;
const CHECKPOINT_EVERY_ITERATIONS = 64;

function* parseIcsItemGen(
  item: { ics: string; href: string },
  meta: ParseCalMeta,
  rangeStart?: Date,
  rangeEnd?: Date,
): Generator<void, CalendarEvent[], void> {
  const events: CalendarEvent[] = [];
  const { ics, href } = item;

  try {
    const jcal = parseIcsToJcal(ics);
    const comp = new ICAL.Component(jcal);
    const vevents = comp.getAllSubcomponents('vevent');
    const vtodos = comp.getAllSubcomponents('vtodo');

    for (const vtodo of vtodos) {
      const todo = parseVtodo(vtodo, meta, href);
      if (todo) events.push(todo);
    }

    const masterUids = new Set(
      vevents
        .filter((component) => !component.getFirstPropertyValue('recurrence-id'))
        .map((component) => component.getFirstPropertyValue('uid'))
        .filter((uid): uid is string => typeof uid === 'string'),
    );

    for (const vevent of vevents) {
      const recurrenceProp = propTime(vevent.getFirstProperty('recurrence-id'));
      const uid = vevent.getFirstPropertyValue('uid');
      const orphanRecurrenceProp =
        recurrenceProp && typeof uid === 'string' && !masterUids.has(uid) ? recurrenceProp : undefined;
      if (recurrenceProp && !orphanRecurrenceProp) continue;

      const exceptions = orphanRecurrenceProp
        ? []
        : vevents.filter(
            (component) => component.getFirstPropertyValue('recurrence-id') && component.getFirstPropertyValue('uid') === uid,
          );
      const icalEvent = new ICAL.Event(vevent, { strictExceptions: false, exceptions });
      const tzid = eventTzid(vevent);
      const endTzid = endTzidOf(vevent, tzid);

      const attendees = readAttendees(vevent.getAllProperties('attendee'));

      const location = icalEvent.location ?? appleLocationTitle(vevent) ?? undefined;
      const talkUrl = location && TALK_URL_PATTERN.test(location) ? location : undefined;

      const organizerEmail = organizerEmailOf(vevent);

      const geo = geoOf(vevent);

      const alarms = alarmMinutesList(vevent);

      const attachments = readAttachments(vevent.getAllProperties('attach')).map((a) =>
        stripInlineContent(a),
      );

      const rruleProp = vevent.getFirstProperty('rrule');
      const isRecurring = !!rruleProp;
      const rruleStr: string | undefined = rruleProp
        ? rruleProp.toICALString()
        : undefined;

      const base = {
        uid: icalEvent.uid,
        href,
        calendarId: meta.calendarId,
        accountId: meta.accountId,
        summary: icalEvent.summary,
        description: icalEvent.description ?? undefined,
        location,
        allDay: icalEvent.startDate.isDate,
        color: meta.color,
        attendees,
        organizerEmail,
        talkUrl,
        geo,
        isRecurring,
        rrule: rruleStr,
        alarms,
        transp: enumProp(vevent, 'transp', EVENT_TRANSP_VALUES),
        status: enumProp(vevent, 'status', EVENT_STATUS_VALUES),
        eventColor: colorProp(vevent),
        attachments,
      };

      if (isRecurring && (rangeStart || rangeEnd)) {
        const endsInOtherZone = !icalEvent.startDate.isDate && endTzid !== tzid;
        const durationMs = endsInOtherZone
          ? resolveInstant(icalEvent.endDate, endTzid).getTime() - resolveInstant(icalEvent.startDate, tzid).getTime()
          : icalEvent.endDate.toJSDate().getTime() - icalEvent.startDate.toJSDate().getTime();
        const rangeStartMs = rangeStart?.getTime() ?? -Infinity;
        const rangeEndMs = rangeEnd?.getTime() ?? Infinity;

        const overrides: ICAL.Event[] = Object.values(icalEvent.exceptions ?? {});
        const overriddenSlots = new Map(overrides.map((override) => {
          const slot = propTime(override.component.getFirstProperty('recurrence-id'))!;
          const isUtc = slot.time.zone === ICAL.Timezone.utcTimezone;
          return [override, resolveInstant(slot.time, isUtc ? undefined : slot.tzid ?? tzid)];
        }));
        const overriddenTimes = new Set([...overriddenSlots.values()].map((instant) => instant.getTime()));
        const excluded = excludedInstants(vevent, tzid);
        const canPrefilter = icalEvent.rangeExceptions.length === 0;

        const inRange = (start: Date, end: Date) =>
          start.getTime() < rangeEndMs && end.getTime() > rangeStartMs;

        const pushOccurrence = (slot: ICAL.Time, slotStart: Date, item: ICAL.Event | undefined, startDate: ICAL.Time, endDate: ICAL.Time) => {
          const occTzid = occurrenceTzid(item, tzid);
          const occStart = resolveInstant(startDate, occTzid);
          const override = item && item.component !== vevent ? item.component : undefined;
          const occEnd = !override && endsInOtherZone
            ? new Date(occStart.getTime() + durationMs)
            : resolveInstant(endDate, override ? endTzidOf(override, occTzid) : occTzid, true);

          if (!inRange(occStart, occEnd)) return false;

          const fieldOverrides = override ? exceptionFields(override) : {};
          const occAttachments = (fieldOverrides.attachments ?? base.attachments)?.map((a) =>
            stripInlineContent(a, true),
          );

          events.push({
            ...base,
            ...fieldOverrides,
            attachments: occAttachments,
            uid: `${icalEvent.uid}_occ_${slot.toUnixTime()}`,
            href,
            recurrenceId: slotStart,
            dtstart: occStart,
            dtend: occEnd,
            allDay: startDate.isDate,
          });
          return true;
        };

        const rule = rruleProp.getFirstValue();
        if (rule instanceof ICAL.Recur) alignUntilWithStart(rule, icalEvent.startDate, tzid);
        const iter = icalEvent.iterator();
        let emitted = 0;
        let iterations = 0;
        let nextTime: ICAL.Time;

        const noExceptions = overrides.length === 0 && icalEvent.rangeExceptions.length === 0;
        const seriesDuration = icalEvent.duration;

        let checkpointAt = Date.now();
        while ((nextTime = iter.next()) && emitted < MAX_OCCURRENCES && iterations++ < MAX_ITERATIONS) {
          const slotStart = resolveInstant(nextTime, tzid);
          const slotMs = slotStart.getTime();

          // A non-finite start (unresolvable TZID, corrupt DTSTART) can never
          // be ordered — continuing would spin forever on an unbounded RRULE.
          if (!Number.isFinite(slotMs) || slotMs >= rangeEndMs) break;

          if (excluded.has(slotMs)) continue;

          if (overriddenTimes.has(slotMs)) continue;

          if (canPrefilter && slotMs + durationMs <= rangeStartMs) continue;

          if (noExceptions) {
            const endTime = nextTime.clone();
            endTime.addDuration(seriesDuration);
            if (pushOccurrence(nextTime, slotStart, undefined, nextTime, endTime)) emitted++;
          } else {
            const details = icalEvent.getOccurrenceDetails(nextTime);
            if (pushOccurrence(nextTime, slotStart, details.item, details.startDate, details.endDate)) emitted++;
          }

          if ((iterations & (CHECKPOINT_EVERY_ITERATIONS - 1)) === 0
              && Date.now() - checkpointAt >= EXPANSION_CHECKPOINT_MS) {
            checkpointAt = Date.now();
            yield;
          }
        }

        for (const [override, slotStart] of overriddenSlots) {
          if (emitted >= MAX_OCCURRENCES) break;
          if (excluded.has(slotStart.getTime())) continue;
          if (pushOccurrence(override.recurrenceId, slotStart, override, override.startDate, override.endDate)) emitted++;
        }
      } else {
        const start = resolveInstant(icalEvent.startDate, tzid);
        const end = resolveInstant(icalEvent.endDate, endTzid, true);
        if (orphanRecurrenceProp && (rangeStart || rangeEnd)) {
          const rangeStartMs = rangeStart?.getTime() ?? -Infinity;
          const rangeEndMs = rangeEnd?.getTime() ?? Infinity;
          if (!(start.getTime() < rangeEndMs && end.getTime() > rangeStartMs)) continue;
        }
        events.push({
          ...base,
          ...(orphanRecurrenceProp
            ? {
                uid: `${icalEvent.uid}_occ_${orphanRecurrenceProp.time.toUnixTime()}`,
                recurrenceId: resolveInstant(orphanRecurrenceProp.time, orphanRecurrenceProp.tzid ?? tzid),
              }
            : {}),
          dtstart: start,
          dtend: end,
        });
      }
    }
  } catch (error) {
    console.warn(`[caldav-parse] failed to parse ICS (${href}):`, error);
  }

  return events;
}

export function parseIcsItem(
  item: { ics: string; href: string },
  meta: ParseCalMeta,
  rangeStart?: Date,
  rangeEnd?: Date,
): CalendarEvent[] {
  const gen = parseIcsItemGen(item, meta, rangeStart, rangeEnd);
  let step = gen.next();
  while (!step.done) step = gen.next();
  return step.value;
}

export async function parseIcsItemAsync(
  item: { ics: string; href: string },
  meta: ParseCalMeta,
  rangeStart?: Date,
  rangeEnd?: Date,
): Promise<CalendarEvent[]> {
  const gen = parseIcsItemGen(item, meta, rangeStart, rangeEnd);
  let step = gen.next();
  while (!step.done) {
    await yieldToUI();
    step = gen.next();
  }
  return step.value;
}

export function extractDtstartTzid(ics: string): string | undefined {
  const m = ics.match(/^DTSTART[^:\r\n]*;TZID=([^:;\r\n]+)/m);
  const tzid = m?.[1];
  return tzid && isValidTimeZone(tzid) ? tzid : undefined;
}

export function extractDtstartDtend(ics: string): { dtstart: Date; dtend: Date } | undefined {
  try {
    const comp = new ICAL.Component(parseIcsToJcal(ics));
    const master = comp
      .getAllSubcomponents('vevent')
      .find((v: ICAL.Component) => !v.getFirstPropertyValue('recurrence-id'));
    if (!master) return undefined;
    const icalEvent = new ICAL.Event(master, { strictExceptions: false });
    const tzid = eventTzid(master);
    return {
      dtstart: resolveInstant(icalEvent.startDate, tzid),
      dtend: resolveInstant(icalEvent.endDate, endTzidOf(master, tzid), true),
    };
  } catch {
    return undefined;
  }
}

export function extractSequence(ics: string): number {
  const m = ics.match(/^SEQUENCE:(\d+)/m);
  const n = m ? Number(m[1]) : 0;
  return Number.isFinite(n) ? n : 0;
}

const WRITER_MANAGED_PROPS = new Set([
  'uid', 'dtstamp', 'sequence', 'dtstart', 'dtend', 'summary', 'description',
  'location', 'rrule', 'organizer', 'attendee', 'recurrence-id', 'last-modified', 'prodid',
  'transp', 'status',
  NO_ALARM_PROP.toLowerCase(),
]);

export function extractExtraVeventLines(ics: string, targetUid?: string): string[] {
  try {
    const comp = new ICAL.Component(parseIcsToJcal(ics));
    const vevents = comp.getAllSubcomponents('vevent');
    if (vevents.length === 0) return [];
    const master =
      vevents.find((v: ICAL.Component) => {
        if (v.getFirstPropertyValue('recurrence-id')) return false;
        if (!targetUid) return true;
        const uid = v.getFirstPropertyValue('uid');
        return uid === targetUid;
      }) ??
      vevents[0];
    return master
      .getAllProperties()
      .filter((p: ICAL.Property) => !WRITER_MANAGED_PROPS.has(p.name))
      .map((p: ICAL.Property) => p.toICALString());
  } catch {
    return [];
  }
}

const LOCATION_BOUND_PROPS = /^(geo|x-apple-structured-location|x-apple-ab-traveltime|x-apple-ablabel)[;:]/i;

export function dropLocationBoundLines(lines: string[]): string[] {
  return lines.filter((line) => !LOCATION_BOUND_PROPS.test(line));
}

export function parseIcsObjects(
  items: { ics: string; href: string }[],
  meta: ParseCalMeta,
  rangeStart?: Date,
  rangeEnd?: Date,
): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  for (const item of items) {
    const parsed = parseIcsItem(item, meta, rangeStart, rangeEnd);
    if (parsed.length) events.push(...parsed);
  }
  return events;
}

export async function parseIcsObjectsAsync(
  items: { ics: string; href: string }[],
  meta: ParseCalMeta,
  rangeStart?: Date,
  rangeEnd?: Date,
  frameBudgetMs = 16,
  chunkSize = 10,
): Promise<CalendarEvent[]> {
  const events: CalendarEvent[] = [];
  let sliceStart = Date.now();

  for (let i = 0; i < items.length; i += chunkSize) {
    const batch = items.slice(i, i + chunkSize);
    for (const item of batch) {
      const parsed = await parseIcsItemAsync(item, meta, rangeStart, rangeEnd);
      if (parsed.length) events.push(...parsed);
    }

    if (i + chunkSize < items.length && Date.now() - sliceStart >= frameBudgetMs) {
      await yieldToUI();
      sliceStart = Date.now();
    }
  }

  return events;
}
