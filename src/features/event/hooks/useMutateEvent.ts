import { useCallback, useRef, useState } from 'react';
import { Alert } from 'react-native';
import * as Crypto from 'expo-crypto';
import dayjs from 'dayjs';

import { putEvent, updateEvent, deleteEvent, moveEvent, fetchEventIcs, buildEventHref } from '@/services/nextcloud/caldav';
import { enqueueForResource } from '@/utils/resourceMutex';
import { forceCalendarFullResync } from '@/database/sync';
import { createTalkRoom } from '@/services/nextcloud/talk';
import { describeMutationError } from '@/services/shared/errors';
import { buildIcs, buildAllDayIcs, buildExceptionIcs, cloneEventIcs, injectExdate, truncateRruleUntil, shiftIcsDates, upsertOverride } from '@/utils/ics';
import { parseIcsObjects, extractDtstartTzid, extractSequence, extractDtstartDtend, extractExtraVeventLines, dropLocationBoundLines } from '@/utils/caldav-parse';
import { isValidTimeZone } from '@/utils/timezone';
import { parseIcsToEvents } from '@/features/event/utils/icsImport';
import { mergeDirtyFields } from '@/features/event/utils/mergeDirtyFields';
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

export function seriesDeltas(
  occurrence: { dtstart: Date; dtend: Date },
  nextStart: Date,
  nextEnd: Date,
): { deltaStart: number; deltaEnd: number } {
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
): CreateEventInput {
  return {
    ...input,
    dtstart: new Date(masterBounds.dtstart.getTime() + deltaStart),
    dtend: new Date(masterBounds.dtend.getTime() + deltaEnd),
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
  if (account.timezone && isValidTimeZone(account.timezone)) return account.timezone;
  const deviceTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return isValidTimeZone(deviceTz) ? deviceTz : 'UTC';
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
        sequence, status: input.status, transp: input.transp, extraLines: extras,
      })
    : buildIcs({
        uid, summary: input.summary, description, location, geo: input.geo,
        dtstart: input.dtstart, dtend: input.dtend,
        organizerEmail: input.organizerEmail, organizerName: input.organizerName,
        attendees: input.attendees, timezone, rrule: input.rrule, alarms,
        sequence, status: input.status, transp: input.transp, extraLines: extras,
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
  };
}

function expandOccurrences(
  baseUid: string,
  input: CreateEventInput,
  calendar: CalendarMeta,
  account: Account,
  resolved?: { location: string; description: string },
): CalendarEvent[] {
  const timezone = resolveTimezone(account);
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
      const optimistic = input.rrule
        ? expandOccurrences(uid, input, calendar, account)
        : [eventFromInput(uid, input, calendar, account)];

      let marked: string[] = [];
      try {
        marked = await insertEvents(optimistic);
        const resolved = await resolveLocationAndDescription(account, input);
        const timezone = resolveTimezone(account);
        const ics = buildIcsForInput(uid, input, resolved.location, resolved.description, timezone, 0, input.extraLines);
        await putEvent(account, calendar, uid, ics);

        const real = input.rrule
          ? expandOccurrences(uid, input, calendar, account, resolved)
          : [eventFromInput(uid, input, calendar, account, resolved)];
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
      return enqueueForResource(event.href, async () => {
        const base = seriesBaseUid(event.uid);
        const snapshot = await snapshotByBase(account.id, base);

        const { dtstart, dtend } = inputDates(input);
        const { deltaStart, deltaEnd } = seriesDeltas(event, dtstart, dtend);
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
        };

        let marked: string[] = [];
        try {
          if (shiftsWholeSeries) {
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
          let timezone = resolveTimezone(account);
          const scheduled = withServerOrganizer(input, event);

          if (!event.isRecurring || scope === 'all') {
            if (datesOnly) {
              const masterIcs = await fetchEventIcs(account, event.href);
              const tz = extractDtstartTzid(masterIcs) ?? timezone;
              const sequence = extractSequence(masterIcs) + 1;
              let newStart = input.dtstart;
              let newEnd = input.dtend;
              if (event.isRecurring) {
                const bounds = extractDtstartDtend(masterIcs);
                if (!bounds) throw new Error('Cannot read the series master to shift it');
                newStart = new Date(bounds.dtstart.getTime() + deltaStart);
                newEnd = new Date(bounds.dtend.getTime() + deltaEnd);
              }
              await updateEvent(account, event.href, shiftIcsDates(masterIcs, newStart, newEnd, tz, input.allDay, sequence));
            } else {
              let uid = event.uid;
              let masterInput = scheduled;
              let mergedLocation = location;
              let mergedDescription = description;
              let sequence = 0;
              let preserved: string[] = [];
              const rebaseOnServer = async (masterIcs: string) => {
                // Three-way field merge: the form resubmits every field, so a
                // plain save would revert concurrent server edits even in
                // fields the user never touched — the lost-update this PR
                // guards against, one step later on retry. Untouched fields
                // adopt the fresh server value; edited fields keep the draft.
                const serverEvent = parseIcsToEvents(masterIcs).find((e) => !e.recurrenceId) ?? parseIcsToEvents(masterIcs)[0];
                if (!serverEvent) return;
                const mergedInput = mergeDirtyFields(input, event, serverEvent);
                masterInput = withServerOrganizer(mergedInput, event);
                mergedLocation = mergedInput.location ?? location;
                mergedDescription = mergedInput.description ?? description;
              };
              if (event.isRecurring) {
                const masterIcs = await fetchEventIcs(account, event.href);
                timezone = extractDtstartTzid(masterIcs) ?? timezone;
                sequence = extractSequence(masterIcs) + 1;
                preserved = filterPreserved(extractExtraVeventLines(masterIcs));
                const bounds = extractDtstartDtend(masterIcs);
                if (!bounds) throw new Error('Cannot read the series master to shift it');
                uid = seriesBaseUid(event.uid);
                await rebaseOnServer(masterIcs);
                // Dates of a series shift are derived, not user-typed fields:
                // apply the shift after the merge so it is not clobbered.
                masterInput = shiftedMasterInput(masterInput, bounds, deltaStart, deltaEnd);
              } else {
                try {
                  const masterIcs = await fetchEventIcs(account, event.href);
                  sequence = extractSequence(masterIcs) + 1;
                  preserved = filterPreserved(extractExtraVeventLines(masterIcs));
                  await rebaseOnServer(masterIcs);
                } catch (error) {
                  console.warn('[useUpdateEvent] failed to fetch master ics for sequence/extra lines:', error);
                }
              }
              await updateEvent(account, event.href, buildIcsForInput(uid, masterInput, mergedLocation, mergedDescription, timezone, sequence, preserved));
            }
            if (!event.isRecurring && input.calendarId !== event.calendarId) {
              const cal = calendars.find((c) => c.id === input.calendarId);
              if (!cal) throw new Error('Target calendar not found');
              await moveEvent(account, event.href, cal, event.uid);
            }
          } else if (scope === 'this') {
            const masterIcs = await fetchEventIcs(account, event.href);
            const exIcs = buildExceptionIcs({
              uid: seriesBaseUid(event.uid), summary: input.summary, description, location,
              geo: input.geo,
              dtstart: input.dtstart, dtend: input.dtend, allDay: input.allDay,
              organizerEmail: scheduled.organizerEmail, organizerName: input.organizerName,
              attendees: input.attendees, timezone, recurrenceId: occurrenceSlot(event),
              alarms: resolveAlarms(input),
              sequence: extractSequence(masterIcs) + 1,
              status: input.status, transp: input.transp,
              extraLines: filterPreserved(extractExtraVeventLines(masterIcs)),
            });
            // The override lives in the series resource (CalDAV refuses a second one with its UID).
            await updateEvent(account, event.href, upsertOverride(masterIcs, exIcs));
          } else if (scope === 'thisAndFollowing') {
            const masterIcs = await fetchEventIcs(account, event.href);
            const oneDayBefore = dayjs(occurrenceSlot(event)).subtract(1, 'day').endOf('day').toDate();
            await updateEvent(account, event.href, truncateRruleUntil(masterIcs, oneDayBefore));
            const cal = calendars.find((c) => c.id === event.calendarId) ?? calendars.find((c) => c.id === input.calendarId);
            if (!cal) throw new Error('Calendar not found for new series');
            const newUid = Crypto.randomUUID();
            await putEvent(account, cal, newUid, buildIcsForInput(newUid, scheduled, location, description, timezone, 0, filterPreserved(extractExtraVeventLines(masterIcs))));
          }
        } catch (error) {
          await restoreSeries(account.id, base, snapshot);
          // Delta sync may already have advanced past the conflicting server
          // change while this event was pending — force a full resync so the
          // local copy converges back to server truth instead of staying
          // permanently stale.
          await forceCalendarFullResync(account.id, event.calendarId).catch(() => undefined);
          Alert.alert(i18n.t('event.errorUpdateFailed'), describeMutationError(error));
          // Rethrow so callers can tell failure from success — the edit form
          // must stay open and preserve the user's draft on conflict instead
          // of navigating away and silently discarding it.
          throw error;
        } finally {
          releasePending(marked);
        }
      });
    }, [account, calendars]),
  );
}

export function useDeleteEvent(account: Account) {
  return useAction<{ event: CalendarEvent; scope?: RecurrenceEditScope }>(
    useCallback(async ({ event, scope = 'all' }) => {
      return enqueueForResource(event.href, async () => {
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
          const timezone = resolveTimezone(account);
          const masterIcs = await fetchEventIcs(account, event.href);
          if (scope === 'this') {
            await updateEvent(account, event.href, injectExdate(masterIcs, occurrenceSlot(event), timezone));
          } else if (scope === 'thisAndFollowing') {
            const oneDayBefore = dayjs(occurrenceSlot(event)).subtract(1, 'day').endOf('day').toDate();
            await updateEvent(account, event.href, truncateRruleUntil(masterIcs, oneDayBefore));
          }
        } catch (error) {
          await insertEvents(removed, { trackPending: false });
          await forceCalendarFullResync(account.id, event.calendarId).catch(() => undefined);
          Alert.alert(i18n.t('event.errorDeleteFailed'), describeMutationError(error));
          throw error;
        } finally {
          releasePending(marked);
        }
      });
    }, [account]),
  );
}
