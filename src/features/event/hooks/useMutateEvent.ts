import { useCallback, useRef, useState } from 'react';
import { Alert } from 'react-native';
import * as Crypto from 'expo-crypto';
import dayjs from 'dayjs';

import { putEvent, updateEvent, moveEvent, fetchEventIcs, buildEventHref } from '@/services/nextcloud/caldav';
import { createTalkRoom } from '@/services/nextcloud/talk';
import { describeMutationError } from '@/services/shared/errors';
import { buildIcs, buildAllDayIcs, buildExceptionIcs, cloneEventIcs, truncateRruleUntil, shiftIcsDates, upsertOverride } from '@/utils/ics';
import { parseIcsObjects, extractDtstartTzid, extractSequence, extractDtstartDtend, extractExtraVeventLines, dropLocationBoundLines } from '@/utils/caldav-parse';
import { allDayAlarmMinutes } from '@/features/notifications/alerts';
import { useSettingsStore } from '@/stores/settingsStore';
import i18n from '@/utils/i18n';
import {
  insertEvents,
  patchByUid,
  removeWhere,
  removeWhereWithDeletionJournal,
  restoreSeries,
  snapshotByBase,
  seriesBaseUid,
  shiftSeriesDates,
} from '@/database/eventWrites';
import { deletePendingDeletion } from '@/database/pendingDeletions';
import { releasePending, releasePendingDeletion } from '@/database/pendingWrites';
import { getAccounts } from '@/hooks/useAccounts';
import { commitEventDeletion, PendingDeletionSupersededError, putEventSupersedingDeletion } from '@/features/event/utils/deletionCommit';
import { schedulePendingDeletionReplay } from '@/features/event/utils/pendingDeletionReplay';
import { resolveTimezone } from '@/features/event/utils/timezone';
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
        // putEventSupersedingDeletion sérialise le PUT avec les suppressions
        // en attente sur la même ressource et supersede leur journal : un
        // réimport ne doit jamais être effacé par un retry de suppression.
        await putEventSupersedingDeletion(account, calendar, uid, ics);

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
            let sequence = 0;
            let preserved: string[] = [];
            if (event.isRecurring) {
              const masterIcs = await fetchEventIcs(account, event.href);
              timezone = extractDtstartTzid(masterIcs) ?? timezone;
              sequence = extractSequence(masterIcs) + 1;
              preserved = filterPreserved(extractExtraVeventLines(masterIcs));
              const bounds = extractDtstartDtend(masterIcs);
              if (!bounds) throw new Error('Cannot read the series master to shift it');
              uid = seriesBaseUid(event.uid);
              masterInput = shiftedMasterInput(scheduled, bounds, deltaStart, deltaEnd);
            } else {
              try {
                const masterIcs = await fetchEventIcs(account, event.href);
                sequence = extractSequence(masterIcs) + 1;
                preserved = filterPreserved(extractExtraVeventLines(masterIcs));
              } catch (error) {
                console.warn('[useUpdateEvent] failed to fetch master ics for sequence/extra lines:', error);
              }
            }
            await updateEvent(account, event.href, buildIcsForInput(uid, masterInput, location, description, timezone, sequence, preserved));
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
      const occurrenceStart = scope === 'all' ? undefined : occurrenceSlot(event).getTime();
      const journalDraft = {
        accountId: account.id,
        calendarId: event.calendarId,
        href: event.href,
        baseUid: base,
        scope,
        occurrenceStart,
        // Pour une série all-day, la date calendaire choisie est persistée
        // date-only : le cutoff ne doit pas dépendre du fuseau de l'appareil
        // au moment du commit ou du replay.
        cutoffDate: event.allDay && scope === 'thisAndFollowing'
          ? dayjs(occurrenceSlot(event)).format('YYYY-MM-DD')
          : undefined,
        isRecurring: !!event.isRecurring,
      };

      // Retrait local et journal écrits dans le même batch : à partir d'ici la
      // suppression est une intention durable qui survit au kill de l'app.
      let removal;
      try {
        if (!event.isRecurring || scope === 'all') {
          removal = await removeWhereWithDeletionJournal(account.id, (e) => seriesBaseUid(e.uid) === base, journalDraft);
        } else if (scope === 'thisAndFollowing') {
          removal = await removeWhereWithDeletionJournal(
            account.id,
            (e) => seriesBaseUid(e.uid) === base && new Date(e.dtstart).getTime() >= occurrenceStart!,
            journalDraft,
          );
        } else {
          removal = await removeWhereWithDeletionJournal(account.id, (e) => e.uid === event.uid, journalDraft);
        }
      } catch (error) {
        // Batch rejeté : rien n'a été supprimé ni journalisé — l'événement est
        // intact, un simple message suffit.
        Alert.alert(i18n.t('event.errorDeleteFailed'), describeMutationError(error));
        return;
      }

      const { removed, journalId } = removal;
      const marked = removed.map((e) => eventKey(e.accountId, e.calendarId, e.uid));
      try {
        await commitEventDeletion(account, {
          href: event.href,
          scope,
          occurrenceStart,
          cutoffDate: journalDraft.cutoffDate,
          isRecurring: !!event.isRecurring,
          pendingDeletionId: journalId,
        });
      } catch (error) {
        if (error instanceof PendingDeletionSupersededError) {
          // Un réimport réussi sur la même ressource a déjà annulé cette
          // intention et relâché les gardes — ne rien toucher.
          return;
        }
        if (journalId) {
          // La suppression reste une intention durable : pas de restauration
          // silencieuse. Le journal persistant rejoue au restart/retour réseau,
          // le scheduler couvre le cas où l'app reste ouverte.
          schedulePendingDeletionReplay(() => {
            const fresh = getAccounts();
            return fresh.length > 0 ? fresh : [account];
          });
          Alert.alert(i18n.t('event.errorDeleteWillRetry'), describeMutationError(error));
          return;
        }
        // Filet de sécurité pour une suppression sans journal — ne devrait pas
        // arriver, mais dans ce cas seule la restauration évite la perte.
        await insertEvents(removed, { trackPending: false });
        releasePending(marked);
        Alert.alert(i18n.t('event.errorDeleteFailed'), describeMutationError(error));
        return;
      }

      if (journalId) {
        try {
          await deletePendingDeletion(journalId);
        } catch (error) {
          console.warn('[useDeleteEvent] deletion journal cleanup failed:', String(error));
        }
        releasePendingDeletion(journalId);
      }
      releasePending(marked);
    }, [account]),
  );
}
