import { useCallback, useRef, useState } from 'react';
import { Alert } from 'react-native';
import * as Crypto from 'expo-crypto';
import dayjs from 'dayjs';

import { putEvent, updateEvent, deleteEvent, moveEvent, fetchEventIcs, buildEventHref } from '@/services/nextcloud/caldav';
import { createTalkRoom } from '@/services/nextcloud/talk';
import { describeMutationError } from '@/services/shared/errors';
import { buildIcs, buildAllDayIcs, buildExceptionIcs, cloneEventIcs, injectExdate, truncateRruleUntil, shiftIcsDates, upsertOverride } from '@/utils/ics';
import { parseIcsObjects, extractDtstartTzid, extractSequence, extractDtstartDtend, extractExtraVeventLines, dropLocationBoundLines, extractVtimezoneLines } from '@/utils/caldav-parse';
import { isValidTimeZone, resolveAccountTimezone, shiftWallInstant, wallDiffMs } from '@/utils/timezone';
import { allDayAlarmMinutes } from '@/features/notifications/alerts';
import { useSettingsStore } from '@/stores/settingsStore';
import i18n from '@/utils/i18n';
import {
  insertEvents,
  patchByUid,
  removeWhere,
  restoreSeries,
  snapshotByBase,
  seriesBaseUid,
  shiftSeriesDates,
} from '@/database/eventWrites';
import { releasePending } from '@/database/pendingWrites';
import { eventKey } from '@/database/sync';
import { occurrenceSlot } from '@/features/event/occurrenceTarget';
import type { Account, CalendarMeta, CalendarEvent, CreateEventInput, RecurrenceEditScope } from '@/types';

const TALK_URL_PATTERN = /\/call\//;

/**
 * Wall-clock deltas when `tz` is given: how much the clock digits move in the event zone.
 * Recurrence is anchored to wall time (10:00 every Monday means 10:00 whatever the season),
 * so a series shift must carry wall time — a raw UTC delta measured on the edited occurrence
 * drifts when the master's offsets differ (divergent DST calendars across zones).
 */
export function seriesDeltas(
  occurrence: { dtstart: Date; dtend: Date },
  nextStart: Date,
  nextEnd: Date,
  tz?: string | null,
): { deltaStart: number; deltaEnd: number } {
  if (tz && isValidTimeZone(tz)) {
    return {
      deltaStart: wallDiffMs(nextStart, occurrence.dtstart, tz),
      deltaEnd: wallDiffMs(nextEnd, occurrence.dtend, tz),
    };
  }
  return {
    deltaStart: nextStart.getTime() - occurrence.dtstart.getTime(),
    deltaEnd: nextEnd.getTime() - occurrence.dtend.getTime(),
  };
}

export function shiftedMasterInput(
  input: CreateEventInput,
  masterBounds: { dtstart: Date; dtend: Date },
  deltaStart: number,
  deltaEnd: number,
  tz?: string | null,
): CreateEventInput {
  const shift = (d: Date, delta: number) =>
    tz && isValidTimeZone(tz) ? shiftWallInstant(d, delta, tz) : new Date(d.getTime() + delta);
  return {
    ...input,
    dtstart: shift(masterBounds.dtstart, deltaStart),
    dtend: shift(masterBounds.dtend, deltaEnd),
  };
}

export function useAction<V>(run: (value: V) => Promise<void>): {
  mutate: (value: V) => void;
  mutateAsync: (value: V) => Promise<void>;
  isPending: boolean;
} {
  const [isPending, setIsPending] = useState(false);
  const mutateAsync = useCallback(
    async (value: V) => {
      setIsPending(true);
      try {
        await run(value);
      } finally {
        setIsPending(false);
      }
    },
    [run],
  );
  const mutate = useCallback((value: V) => { void mutateAsync(value); }, [mutateAsync]);
  return { mutate, mutateAsync, isPending };
}

function resolveTimezone(account: Account): string {
  return resolveAccountTimezone(account);
}

/** A valid per-event override from the form, or undefined to fall back. */
function inputTimezone(input: CreateEventInput): string | undefined {
  return input.timezone && isValidTimeZone(input.timezone) ? input.timezone : undefined;
}

/**
 * The TZID of the series master, when Intl can resolve it. A non-IANA TZID
 * (e.g. "W. Europe Standard Time") can't produce wall stamps or offsets —
 * callers fall back rather than write an unresolvable zone.
 */
function masterTzid(ics: string): string | undefined {
  const tzid = extractDtstartTzid(ics);
  return tzid && isValidTimeZone(tzid) ? tzid : undefined;
}

function resolveCalendar(calendars: CalendarMeta[], calendarId: string): CalendarMeta | undefined {
  return calendars.find((c) => c.id === calendarId) ?? calendars[0];
}

function resolveAlarms(input: CreateEventInput): number[] | undefined {
  if (input.alarms !== undefined) return input.alarms;
  const { timedAlerts, allDayAlerts } = useSettingsStore.getState();
  const defaults = input.allDay ? allDayAlerts.map(allDayAlarmMinutes) : timedAlerts;
  return defaults.length ? defaults : undefined;
}

function buildIcsForInput(
  uid: string,
  input: CreateEventInput,
  location: string,
  description: string,
  timezone: string,
  sequence = 0,
  extraLines: string[] = [],
  calendarLines: string[] = [],
): string {
  const alarms = resolveAlarms(input);
  const extras = input.rrule
    ? extraLines.filter((line) => !/^RRULE:/i.test(line))
    : extraLines;
  return input.allDay
    ? buildAllDayIcs({
        uid, summary: input.summary, description, location, geo: input.geo,
        dtstart: input.dtstart, dtend: input.dtend,
        organizerEmail: input.organizerEmail, organizerName: input.organizerName,
        attendees: input.attendees, rrule: input.rrule, alarms,
        sequence, status: input.status, transp: input.transp, extraLines: extras, calendarLines,
      })
    : buildIcs({
        uid, summary: input.summary, description, location, geo: input.geo,
        dtstart: input.dtstart, dtend: input.dtend,
        organizerEmail: input.organizerEmail, organizerName: input.organizerName,
        attendees: input.attendees, timezone, rrule: input.rrule, alarms,
        sequence, status: input.status, transp: input.transp, extraLines: extras, calendarLines,
      });
}

function withServerOrganizer(input: CreateEventInput, event: CalendarEvent): CreateEventInput {
  return event.organizerEmail
    ? { ...input, organizerEmail: event.organizerEmail }
    : input;
}

async function resolveLocationAndDescription(
  account: Account,
  input: CreateEventInput,
): Promise<{ location: string; description: string }> {
  let location = input.location ?? '';
  let description = input.description ?? '';
  if (input.withTalkRoom) {
    const room = await createTalkRoom(account, input.summary, input.talkRoomType ?? 'private');
    location = room.url;
    description = description ? `${description}\n\nTalk: ${room.url}` : `Talk: ${room.url}`;
  }
  return { location, description };
}

function inputDates(input: CreateEventInput): { dtstart: Date; dtend: Date } {
  if (input.allDay) {
    return {
      dtstart: dayjs(input.dtstart).startOf('day').toDate(),
      dtend: dayjs(input.dtend).startOf('day').toDate(),
    };
  }
  return { dtstart: input.dtstart, dtend: input.dtend };
}

function eventFromInput(
  uid: string,
  input: CreateEventInput,
  calendar: CalendarMeta,
  account: Account,
  resolved?: { location: string; description: string },
  timezone?: string,
): CalendarEvent {
  const location = resolved?.location ?? input.location ?? '';
  const description = resolved?.description ?? input.description ?? '';
  const { dtstart, dtend } = inputDates(input);
  return {
    uid,
    href: buildEventHref(calendar, uid),
    calendarId: calendar.id,
    accountId: account.id,
    summary: input.summary,
    description: description || undefined,
    location: location || undefined,
    dtstart,
    dtend,
    allDay: input.allDay,
    color: calendar.color,
    attendees: input.attendees,
    organizerEmail: input.organizerEmail,
    talkUrl: TALK_URL_PATTERN.test(location) ? location : undefined,
    geo: input.geo,
    isRecurring: !!input.rrule,
    rrule: undefined,
    alarms: resolveAlarms(input),
    transp: input.transp,
    status: input.status,
    timezone: input.allDay ? undefined : timezone,
  };
}

function expandOccurrences(
  baseUid: string,
  input: CreateEventInput,
  calendar: CalendarMeta,
  account: Account,
  timezone: string,
  resolved?: { location: string; description: string },
): CalendarEvent[] {
  const location = resolved?.location ?? input.location ?? '';
  const description = resolved?.description ?? input.description ?? '';
  const ics = buildIcsForInput(baseUid, input, location, description, timezone, 0, input.extraLines);
  const rangeStart = dayjs(input.dtstart).subtract(1, 'month').toDate();
  const rangeEnd = dayjs(input.dtstart).add(3, 'month').toDate();
  return parseIcsObjects(
    [{ ics, href: buildEventHref(calendar, baseUid) }],
    { calendarId: calendar.id, accountId: account.id, color: calendar.color },
    rangeStart,
    rangeEnd,
  );
}

export function useCreateEvent(account: Account, calendars: CalendarMeta[]) {
  return useAction<CreateEventInput>(
    useCallback(async (input: CreateEventInput) => {
      const calendar = resolveCalendar(calendars, input.calendarId);
      if (!calendar) return;

      const uid = input.uid ?? Crypto.randomUUID();
      const timezone = inputTimezone(input) ?? resolveTimezone(account);
      const optimistic = input.rrule
        ? expandOccurrences(uid, input, calendar, account, timezone)
        : [eventFromInput(uid, input, calendar, account, undefined, timezone)];

      let marked: string[] = [];
      try {
        marked = await insertEvents(optimistic);
        const resolved = await resolveLocationAndDescription(account, input);
        const ics = buildIcsForInput(uid, input, resolved.location, resolved.description, timezone, 0, input.extraLines);
        await putEvent(account, calendar, uid, ics);

        const real = input.rrule
          ? expandOccurrences(uid, input, calendar, account, timezone, resolved)
          : [eventFromInput(uid, input, calendar, account, resolved, timezone)];
        await insertEvents(real, { trackPending: false });
      } catch (error) {
        await removeWhere(account.id, (e) => seriesBaseUid(e.uid) === uid, { trackPending: false });
        Alert.alert(i18n.t('event.errorCreateFailed'), describeMutationError(error));
      } finally {
        releasePending(marked);
      }
    }, [account, calendars]),
  );
}

export function useDuplicateEvent(account: Account, calendars: CalendarMeta[]) {
  const uidRef = useRef<string | undefined>(undefined);
  const action = useAction<{ event: CalendarEvent }>(
    useCallback(async ({ event }) => {
      const calendar = resolveCalendar(calendars, event.calendarId);
      if (!calendar) return;

      const newUid = Crypto.randomUUID();
      let cloneIcs: string;
      try {
        cloneIcs = cloneEventIcs(await fetchEventIcs(account, event.href), newUid);
      } catch (error) {
        Alert.alert(i18n.t('event.errorDuplicateFailed'), describeMutationError(error));
        return;
      }

      const optimistic = parseIcsObjects(
        [{ ics: cloneIcs, href: buildEventHref(calendar, newUid) }],
        { calendarId: calendar.id, accountId: account.id, color: calendar.color },
        dayjs(event.dtstart).subtract(1, 'month').toDate(),
        dayjs(event.dtstart).add(3, 'month').toDate(),
      );
      const marked = await insertEvents(optimistic);

      try {
        await putEvent(account, calendar, newUid, cloneIcs);
      } catch (error) {
        await removeWhere(account.id, (e) => seriesBaseUid(e.uid) === newUid, { trackPending: false });
        Alert.alert(i18n.t('event.errorDuplicateFailed'), describeMutationError(error));
        return;
      } finally {
        releasePending(marked);
      }
      uidRef.current = optimistic[0]?.uid ?? newUid;
    }, [account, calendars]),
  );
  return { ...action, getDuplicatedUid: () => uidRef.current };
}

export function useUpdateEvent(account: Account, calendars: CalendarMeta[]) {
  return useAction<{ event: CalendarEvent; input: CreateEventInput; scope?: RecurrenceEditScope; datesOnly?: boolean }>(
    useCallback(async ({ event, input, scope = 'all', datesOnly = false }) => {
      const base = seriesBaseUid(event.uid);
      const snapshot = await snapshotByBase(account.id, base);

      const { dtstart, dtend } = inputDates(input);
      // Wall-clock deltas are computed per branch, once the series zone is known:
      // the zone the user edited in defines what 'move to 11:00' means for the master.
      const deltasFor = (tz: string | null) => seriesDeltas(event, dtstart, dtend, tz);
      const shiftsWholeSeries = event.isRecurring && scope === 'all';
      const calendarChanged = !event.isRecurring && input.calendarId !== event.calendarId;
      const targetCal = calendarChanged ? calendars.find((c) => c.id === input.calendarId) : undefined;

      const nextLocation = input.location ?? event.location;
      const locationChanged = (nextLocation ?? '') !== (event.location ?? '');
      const dropStaleGeo = locationChanged || input.geo != null;
      const filterPreserved = (lines: string[]) =>
        dropStaleGeo ? dropLocationBoundLines(lines) : lines;

      const nonTemporalPatch = {
        summary: input.summary,
        allDay: input.allDay,
        description: input.description ?? event.description,
        location: nextLocation,
        geo: input.geo ?? (locationChanged ? undefined : event.geo),
        attendees: input.attendees,
        alarms: resolveAlarms(input),
        transp: input.transp ?? event.transp,
        status: input.status ?? event.status,
        timezone: input.allDay ? undefined : inputTimezone(input) ?? event.timezone,
      };

      let marked: string[] = [];
      try {
        if (shiftsWholeSeries) {
          // Optimistic cache shift — overwritten by the server sync that follows; the
          // authoritative wall-clock shift is recomputed per branch once the series
          // master zone is read. The input zone is already enough for a close preview.
          const deviceTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
          const { deltaStart, deltaEnd } = deltasFor(input.allDay ? deviceTz : (inputTimezone(input) ?? null));
          marked = await shiftSeriesDates(account.id, base, deltaStart, deltaEnd, datesOnly ? {} : nonTemporalPatch);
        } else {
          marked = await patchByUid(account.id, event.uid, {
            ...(datesOnly ? {} : nonTemporalPatch),
            dtstart,
            dtend,
            ...(targetCal && {
              calendarId: targetCal.id,
              color: targetCal.color,
              href: buildEventHref(targetCal, event.uid),
            }),
          });
        }

        const { location, description } = await resolveLocationAndDescription(account, input);
        let timezone = inputTimezone(input) ?? resolveTimezone(account);
        const scheduled = withServerOrganizer(input, event);

        if (!event.isRecurring || scope === 'all') {
          if (datesOnly) {
            const masterIcs = await fetchEventIcs(account, event.href);
            const tz = masterTzid(masterIcs) ?? timezone;
            const sequence = extractSequence(masterIcs) + 1;
            let newStart = input.dtstart;
            let newEnd = input.dtend;
            if (event.isRecurring) {
              const bounds = extractDtstartDtend(masterIcs);
              if (!bounds) throw new Error('Cannot read the series master to shift it');
              const deviceTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
              const shiftTz = input.allDay ? deviceTz : (inputTimezone(input) ?? tz);
              const { deltaStart, deltaEnd } = deltasFor(shiftTz);
              const shift = (d: Date, delta: number) =>
                shiftTz && isValidTimeZone(shiftTz)
                  ? shiftWallInstant(d, delta, shiftTz)
                  : new Date(d.getTime() + delta);
              newStart = shift(bounds.dtstart, deltaStart);
              newEnd = shift(bounds.dtend, deltaEnd);
            }
            await updateEvent(account, event.href, shiftIcsDates(masterIcs, newStart, newEnd, tz, input.allDay, sequence));
          } else {
            let uid = event.uid;
            let masterInput = scheduled;
            let sequence = 0;
            let preserved: string[] = [];
            let calendarLines: string[] = [];
            if (event.isRecurring) {
              const masterIcs = await fetchEventIcs(account, event.href);
              timezone = inputTimezone(input) ?? masterTzid(masterIcs) ?? timezone;
              sequence = extractSequence(masterIcs) + 1;
              preserved = filterPreserved(extractExtraVeventLines(masterIcs));
              calendarLines = extractVtimezoneLines(masterIcs, timezone);
              const bounds = extractDtstartDtend(masterIcs);
              if (!bounds) throw new Error('Cannot read the series master to shift it');
              uid = seriesBaseUid(event.uid);
              // All-day series shift by whole calendar days: digit-space wall math in the
              // device zone keeps midnight-to-midnight deltas at exact 24h multiples even
              // across the device DST transitions that would skew raw instant arithmetic.
              const deviceTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
              const shiftTz = input.allDay ? deviceTz : (inputTimezone(input) ?? masterTzid(masterIcs) ?? timezone);
              const { deltaStart, deltaEnd } = deltasFor(shiftTz);
              masterInput = shiftedMasterInput(scheduled, bounds, deltaStart, deltaEnd, shiftTz);
            } else {
              try {
                const masterIcs = await fetchEventIcs(account, event.href);
                timezone = inputTimezone(input) ?? masterTzid(masterIcs) ?? timezone;
                sequence = extractSequence(masterIcs) + 1;
                preserved = filterPreserved(extractExtraVeventLines(masterIcs));
                calendarLines = extractVtimezoneLines(masterIcs, timezone);
              } catch (error) {
                console.warn('[useUpdateEvent] failed to fetch master ics for sequence/extra lines:', error);
              }
            }
            await updateEvent(account, event.href, buildIcsForInput(uid, masterInput, location, description, timezone, sequence, preserved, calendarLines));
          }
          if (!event.isRecurring && input.calendarId !== event.calendarId) {
            const cal = calendars.find((c) => c.id === input.calendarId);
            if (!cal) throw new Error('Target calendar not found');
            await moveEvent(account, event.href, cal, event.uid);
          }
        } else if (scope === 'this') {
          const masterIcs = await fetchEventIcs(account, event.href);
          const masterTz = masterTzid(masterIcs) ?? timezone;
          const exTz = inputTimezone(input) ?? masterTz;
          const exIcs = buildExceptionIcs({
            uid: seriesBaseUid(event.uid), summary: input.summary, description, location,
            geo: input.geo,
            dtstart: input.dtstart, dtend: input.dtend, allDay: input.allDay,
            organizerEmail: scheduled.organizerEmail, organizerName: input.organizerName,
            attendees: input.attendees, timezone: exTz, recurrenceId: occurrenceSlot(event), recurrenceIdTzid: masterTz,
            alarms: resolveAlarms(input),
            sequence: extractSequence(masterIcs) + 1,
            status: input.status, transp: input.transp,
            extraLines: filterPreserved(extractExtraVeventLines(masterIcs)),
            calendarLines: extractVtimezoneLines(masterIcs, exTz),
          });
          // The override lives in the series resource (CalDAV refuses a second one with its UID).
          await updateEvent(account, event.href, upsertOverride(masterIcs, exIcs));
        } else if (scope === 'thisAndFollowing') {
          const masterIcs = await fetchEventIcs(account, event.href);
          timezone = inputTimezone(input) ?? masterTzid(masterIcs) ?? timezone;
          const oneDayBefore = dayjs(occurrenceSlot(event)).subtract(1, 'day').endOf('day').toDate();
          await updateEvent(account, event.href, truncateRruleUntil(masterIcs, oneDayBefore));
          const cal = calendars.find((c) => c.id === event.calendarId) ?? calendars.find((c) => c.id === input.calendarId);
          if (!cal) throw new Error('Calendar not found for new series');
          const newUid = Crypto.randomUUID();
          await putEvent(account, cal, newUid, buildIcsForInput(newUid, scheduled, location, description, timezone, 0, filterPreserved(extractExtraVeventLines(masterIcs)), extractVtimezoneLines(masterIcs, timezone)));
        }
      } catch (error) {
        await restoreSeries(account.id, base, snapshot);
        Alert.alert(i18n.t('event.errorUpdateFailed'), describeMutationError(error));
      } finally {
        releasePending(marked);
      }
    }, [account, calendars]),
  );
}

export function useDeleteEvent(account: Account) {
  return useAction<{ event: CalendarEvent; scope?: RecurrenceEditScope }>(
    useCallback(async ({ event, scope = 'all' }) => {
      const base = seriesBaseUid(event.uid);
      let removed: CalendarEvent[] = [];
      let marked: string[] = [];
      try {
        if (!event.isRecurring || scope === 'all') {
          removed = await removeWhere(account.id, (e) => seriesBaseUid(e.uid) === base);
        } else if (scope === 'thisAndFollowing') {
          const from = occurrenceSlot(event).getTime();
          removed = await removeWhere(
            account.id,
            (e) => seriesBaseUid(e.uid) === base && new Date(e.dtstart).getTime() >= from,
          );
        } else {
          removed = await removeWhere(account.id, (e) => e.uid === event.uid);
        }
        marked = removed.map((e) => eventKey(e.accountId, e.calendarId, e.uid));

        if (!event.isRecurring || scope === 'all') {
          await deleteEvent(account, event.href);
          return;
        }
        const masterIcs = await fetchEventIcs(account, event.href);
        const timezone = masterTzid(masterIcs) ?? resolveTimezone(account);
        if (scope === 'this') {
          await updateEvent(account, event.href, injectExdate(masterIcs, occurrenceSlot(event), timezone));
        } else if (scope === 'thisAndFollowing') {
          const oneDayBefore = dayjs(occurrenceSlot(event)).subtract(1, 'day').endOf('day').toDate();
          await updateEvent(account, event.href, truncateRruleUntil(masterIcs, oneDayBefore));
        }
      } catch (error) {
        await insertEvents(removed, { trackPending: false });
        Alert.alert(i18n.t('event.errorDeleteFailed'), describeMutationError(error));
      } finally {
        releasePending(marked);
      }
    }, [account]),
  );
}
