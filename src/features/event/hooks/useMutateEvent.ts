import { useCallback, useRef, useState } from 'react';
import { Alert } from 'react-native';
import * as Crypto from 'expo-crypto';
import dayjs from 'dayjs';

import { putEvent, updateEvent, deleteEvent, moveEvent, fetchEventIcs, fetchEventResource, buildEventHref } from '@/services/nextcloud/caldav';
import { createTalkRoom } from '@/services/nextcloud/talk';
import { describeMutationError, HttpError } from '@/services/shared/errors';
import { buildIcs, buildAllDayIcs, cloneEventIcs } from '@/utils/ics';
import { editOccurrence, editWholeEvent, endSeriesBefore, removeOccurrence, splitSeries } from '@/utils/icsEdit';
import { parseIcsObjects } from '@/utils/caldav-parse';
import { isValidTimeZone } from '@/utils/timezone';
import { allDayAlarmMinutes } from '@/features/notifications/alerts';
import { useSettingsStore } from '@/stores/settingsStore';
import i18n from '@/utils/i18n';
import {
  insertEvents,
  patchEvent,
  patchSeries,
  removeFromSeries,
  restoreSeries,
  snapshotSeries,
} from '@/database/eventWrites';
import { releasePending, requestFullReread } from '@/database/pendingWrites';
import { syncCalendarDelta } from '@/database/sync';
import { occurrenceSlot } from '@/features/event/occurrenceTarget';
import { sameVersion, serverVersionOf } from '@/features/event/utils/serverConflict';
import { editServerCopy, writeOptimistically } from '@/features/event/utils/serverWrites';
import type { Account, CalendarMeta, CalendarEvent, CreateEventInput, RecurrenceEditScope, TalkRoomType } from '@/types';

const TALK_URL_PATTERN = /\/call\//;

export type CreateOutcome = 'saved' | 'failed';
export type UpdateOutcome = CreateOutcome | 'conflict';

export function useAction<V, R = void>(run: (value: V) => Promise<R>): {
  mutate: (value: V) => void;
  mutateAsync: (value: V) => Promise<R>;
  isPending: boolean;
} {
  const [isPending, setIsPending] = useState(false);
  const mutateAsync = useCallback(
    async (value: V) => {
      setIsPending(true);
      try {
        return await run(value);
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

function buildIcsForInput(uid: string, input: CreateEventInput, timezone: string): string {
  if (input.imported) {
    const { ics, event } = input.imported;
    return editWholeEvent(ics, { before: event, after: input, timezone });
  }
  const { location = '', description = '' } = input;
  const content = { ...input, uid, location, description, alarms: resolveAlarms(input) };
  return input.allDay ? buildAllDayIcs(content) : buildIcs({ ...content, timezone });
}

interface Draft {
  uid: string;
  talkRooms: Map<TalkRoomType, { url: string }>;
}

function useDrafts() {
  const draftsRef = useRef(new Map<string, Draft>());
  return useCallback((key: string) => {
    const draft = draftsRef.current.get(key) ?? { uid: Crypto.randomUUID(), talkRooms: new Map() };
    draftsRef.current.set(key, draft);
    return { draft, finish: () => draftsRef.current.delete(key) };
  }, []);
}

async function withTalkRoom(account: Account, input: CreateEventInput, draft: Draft): Promise<CreateEventInput> {
  if (!input.withTalkRoom) return input;
  const type = input.talkRoomType ?? 'private';
  const room = draft.talkRooms.get(type) ?? await createTalkRoom(account, input.summary, type);
  draft.talkRooms.set(type, room);
  const { url } = room;
  return {
    ...input,
    location: url,
    description: [
      input.description,
      input.location && `${i18n.t('event.location')}: ${input.location}`,
      `Talk: ${url}`,
    ].filter(Boolean).join('\n\n'),
  };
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

function eventsFromIcs(uid: string, ics: string, around: Date, calendar: CalendarMeta, account: Account): CalendarEvent[] {
  return parseIcsObjects(
    [{ ics, href: buildEventHref(calendar, uid) }],
    { calendarId: calendar.id, accountId: account.id, color: calendar.color },
    dayjs(around).subtract(1, 'month').toDate(),
    dayjs(around).add(3, 'month').toDate(),
  );
}

export function useCreateEvent(account: Account, calendars: CalendarMeta[]) {
  const openDraft = useDrafts();
  return useAction<CreateEventInput, CreateOutcome>(
    useCallback(async (input: CreateEventInput) => {
      const calendar = resolveCalendar(calendars, input.calendarId);
      if (!calendar) return 'failed';

      const { draft, finish } = openDraft(input.uid ?? '');
      const uid = input.uid ?? draft.uid;
      const created = { accountId: account.id, calendarId: calendar.id, uid };
      const timezone = resolveTimezone(account);
      const previous = await snapshotSeries(created);
      const show = (resolved: CreateEventInput) =>
        insertEvents(eventsFromIcs(uid, buildIcsForInput(uid, resolved, timezone), input.dtstart, calendar, account));

      let marked: string[] = [];
      try {
        marked = await show(input);
        const resolved = await withTalkRoom(account, input, draft);
        await putEvent(account, calendar, uid, buildIcsForInput(uid, resolved, timezone), {
          onlyIfNew: input.imported && !input.imported.overwrite,
        });
        if (input.withTalkRoom) marked.push(...await show(resolved));
        finish();
        return 'saved';
      } catch (error) {
        await restoreSeries(created, previous);
        Alert.alert(i18n.t('event.errorCreateFailed'), describeMutationError(error));
      } finally {
        releasePending(marked);
      }
      void syncCalendarDelta(account, calendar).catch(() => undefined);
      return 'failed';
    }, [account, calendars, openDraft]),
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

      const optimistic = eventsFromIcs(newUid, cloneIcs, event.dtstart, calendar, account);
      const marked = await insertEvents(optimistic);

      try {
        await putEvent(account, calendar, newUid, cloneIcs);
      } catch (error) {
        await restoreSeries({ accountId: account.id, calendarId: calendar.id, uid: newUid }, []);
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

async function writeSplitSeries(
  account: Account,
  event: CalendarEvent,
  calendar: CalendarMeta,
  { ended, following }: { ended: string; following: string },
  followingUid: string,
  etag: string | undefined,
): Promise<void> {
  await putEvent(account, calendar, followingUid, following);
  try {
    await updateEvent(account, event.href, ended, etag);
  } catch (error) {
    if (error instanceof HttpError) await deleteEvent(account, buildEventHref(calendar, followingUid)).catch(() => undefined);
    throw error;
  }
}

export function useUpdateEvent(account: Account, calendars: CalendarMeta[]) {
  const openDraft = useDrafts();
  return useAction<{ event: CalendarEvent; input: CreateEventInput; scope?: RecurrenceEditScope; datesOnly?: boolean }, UpdateOutcome>(
    useCallback(async ({ event, input, scope = 'all', datesOnly = false }) => {
      const { dtstart, dtend } = inputDates(input);
      const calendar = calendars.find((candidate) => candidate.id === event.calendarId);
      const targetCalendar = !event.isRecurring && input.calendarId !== event.calendarId
        ? calendars.find((candidate) => candidate.id === input.calendarId)
        : undefined;
      const alarms = input.alarms ?? (event.alarms && (resolveAlarms(input) ?? []));
      const locationChanged = (input.location ?? event.location ?? '') !== (event.location ?? '');
      const fields: Partial<CalendarEvent> = datesOnly ? {} : {
        summary: input.summary,
        allDay: input.allDay,
        description: input.description ?? event.description,
        location: input.location ?? event.location,
        geo: input.geo ?? (locationChanged ? undefined : event.geo),
        attendees: input.attendees,
        alarms,
        transp: input.transp ?? event.transp,
        status: input.status ?? event.status,
      };

      const showLocally = () => {
        if (!event.isRecurring || scope !== 'all') return patchEvent(event, { ...fields, dtstart, dtend });
        const startShift = dtstart.getTime() - event.dtstart.getTime();
        const endShift = dtend.getTime() - event.dtend.getTime();
        return patchSeries(event, (occurrence) => ({
          ...fields,
          dtstart: new Date(occurrence.dtstart.getTime() + startShift),
          dtend: new Date(occurrence.dtend.getTime() + endShift),
        }));
      };

      const { draft, finish } = openDraft(`${event.href} ${event.uid}`);

      let newerVersion: CalendarEvent | undefined;
      let serverMayHaveChanged = false;
      let keptDays = false;

      const writeToServer = async () => {
        const { ics, etag } = await fetchEventResource(account, event.href);
        const serverEvent = serverVersionOf(event, ics, scope);
        if (!serverEvent || !sameVersion(event, serverEvent)) {
          newerVersion = serverEvent;
          throw new HttpError(412, 'useUpdateEvent');
        }

        const after = { ...await withTalkRoom(account, input, draft), alarms };
        const edit = { before: event, after, timezone: resolveTimezone(account), datesOnly, onDaysKept: () => { keptDays = true; } };
        if (scope === 'thisAndFollowing' && !calendar) throw new Error('Calendar not found for the new series');
        const split = scope === 'thisAndFollowing' ? splitSeries(ics, edit, draft.uid) : undefined;

        serverMayHaveChanged = true;
        if (split) {
          await writeSplitSeries(account, event, calendar!, split, draft.uid, etag);
          return;
        }
        const editsOccurrence = event.isRecurring && scope === 'this';
        await updateEvent(account, event.href, editsOccurrence ? editOccurrence(ics, edit) : editWholeEvent(ics, edit), etag);
        if (targetCalendar) await moveEvent(account, event.href, targetCalendar, event.uid);
      };

      let outcome: UpdateOutcome;
      try {
        await writeOptimistically(event, targetCalendar ? async () => [] : showLocally, writeToServer);
        outcome = 'saved';
        finish();
        if (keptDays) Alert.alert(i18n.t('event.seriesDaysKeptTitle'), i18n.t('event.seriesDaysKept'));
      } catch (error) {
        Alert.alert(i18n.t('event.errorUpdateFailed'), describeMutationError(error));
        outcome = error instanceof HttpError && error.status === 412 ? 'conflict' : 'failed';
      }

      const touched = [calendar, targetCalendar].filter((candidate) => candidate !== undefined);
      if (outcome !== 'saved') {
        if (newerVersion?.uid === event.uid) await insertEvents([newerVersion], { trackPending: false });
        if (outcome === 'conflict' || serverMayHaveChanged) {
          for (const { id } of touched) requestFullReread(account.id, id);
          const reread = Promise.allSettled(touched.map((candidate) => syncCalendarDelta(account, candidate)));
          if (outcome === 'conflict') await reread;
        }
      } else if (targetCalendar) {
        releasePending(await patchEvent(event, {
          ...fields, dtstart, dtend,
          calendarId: targetCalendar.id, color: targetCalendar.color, href: buildEventHref(targetCalendar, event.uid),
        }));
        void syncCalendarDelta(account, targetCalendar).catch(() => undefined);
      } else if (calendar && (event.isRecurring || input.rrule || input.withTalkRoom)) {
        void syncCalendarDelta(account, calendar).catch(() => undefined);
      }
      return outcome;
    }, [account, calendars, openDraft]),
  );
}

export function useDeleteEvent(account: Account) {
  return useAction<{ event: CalendarEvent; scope?: RecurrenceEditScope }>(
    useCallback(async ({ event, scope = 'all' }) => {
      const wholeEvent = !event.isRecurring || scope === 'all';
      const firstRemoved = occurrenceSlot(event).getTime();
      const isRemoved = (occurrence: CalendarEvent) => {
        if (wholeEvent) return true;
        if (scope === 'this') return occurrence.uid === event.uid;
        return occurrenceSlot(occurrence).getTime() >= firstRemoved;
      };

      try {
        await writeOptimistically(event, () => removeFromSeries(event, isRemoved), async () => {
          if (wholeEvent) await deleteEvent(account, event.href);
          else await editServerCopy(account, event.href, (ics) =>
            !serverVersionOf(event, ics, 'this') ? undefined
              : scope === 'this' ? removeOccurrence(ics, event) : endSeriesBefore(ics, event));
        });
      } catch (error) {
        if (error instanceof HttpError && error.status === 412) requestFullReread(account.id, event.calendarId);
        Alert.alert(i18n.t('event.errorDeleteFailed'), describeMutationError(error));
      }
    }, [account]),
  );
}
