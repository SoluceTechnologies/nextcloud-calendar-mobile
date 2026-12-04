import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useTheme } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react-native';
import dayjs from 'dayjs';
import localizedFormat from 'dayjs/plugin/localizedFormat';

import { useAccounts } from '@/hooks/useAccounts';
import { useCalendars } from '@/hooks/useCalendars';
import { useAccountStore } from '@/stores/accountStore';
import { useCreateEvent } from '@/features/event/hooks/useMutateEvent';
import { HttpError } from '@/services/shared/errors';
import { useImportIcs } from '@/features/event/hooks/useImportIcs';
import { resolveOrganizer } from '@/features/event/utils/organizer';
import {
  eventToFormValues,
  extractOrganizerName,
  splitIcsByUid,
  stripOccurrencesFromGroupIcs,
  uploadIcsEvents,
} from '@/features/event/utils/icsImport';
import { eventExists, seriesExists } from '@/database/eventWrites';
import { syncCalendarDelta } from '@/database/sync';
import { putEvent } from '@/services/nextcloud/caldav';
import { useSettingsStore } from '@/stores/settingsStore';
import { defaultWritableCalendarId, isWritableCalendar } from '@/utils/calendars';
import { goBackOrHome } from '@/utils/navigationGuard';
import { EventForm, type EventFormHandle } from '@/features/event/components/EventForm';
import {
  ViewContainer,
  Stack,
  Typography,
  Button,
  Spinner,
  ScreenHeader,
  IconButton,
  List,
  Item,
  Chip,
} from '@/ui/components';
import type { CalendarEvent, CreateEventInput } from '@/types';

dayjs.extend(localizedFormat);

interface Props {
  uri: string;
}

function formatEventDate(event: CalendarEvent): string {
  const start = dayjs(event.dtstart).format('lll');
  const end = dayjs(event.dtend).format('lll');
  return event.allDay ? dayjs(event.dtstart).format('LL') : `${start} – ${end}`;
}

// Upload units are per-UID groups of original components. Recovered orphan
// occurrences carry a synthetic display uid (`<uid>_occ_<ts>`), so match them
// back to the group their source components live in. Multiple orphans of the
// same series share one group and must upload it once. The same mapping drives
// duplicate detection, so prompt, skip and upload decisions all use the CalDAV
// resource identity rather than display identities.
function groupUidOf(
  event: { uid: string; recurrenceId?: Date; isRecurring?: boolean },
  byUid: Map<string, string>,
): string | null {
  if (byUid.has(event.uid)) return event.uid;
  if (event.recurrenceId && !event.isRecurring) {
    const stripped = event.uid.replace(/_occ_\d+$/, '');
    if (byUid.has(stripped)) return stripped;
  }
  return null;
}

export function IcsImportScreen({ uri }: Props) {
  const { t } = useTranslation();
  const router = useRouter();
  const { colors } = useTheme();
  const formRef = useRef<EventFormHandle>(null);
  const { loading, error, events, originalIcs, reload } = useImportIcs(uri);

  const activeAccountId = useAccountStore((s) => s.activeAccountId);
  const accounts = useAccounts();
  const activeAccount = accounts.find((a) => a.id === activeAccountId) ?? null;
  const { data: calendars = [] } = useCalendars(activeAccount);

  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [savedUids, setSavedUids] = useState<Set<string>>(new Set());
  const [importingAll, setImportingAll] = useState(false);
  const writableCalendars = useMemo(() => calendars.filter(isWritableCalendar), [calendars]);
  const storedDefault = useSettingsStore((s) =>
    activeAccount ? s.defaultCalendarByAccount[activeAccount.id] : undefined,
  );
  const [targetCalendarId, setTargetCalendarId] = useState<string | null>(null);
  const targetCalendar =
    writableCalendars.find((c) => c.id === targetCalendarId) ??
    writableCalendars.find((c) => c.id === defaultWritableCalendarId(writableCalendars, storedDefault));

  useEffect(() => {
    setSavedUids(new Set());
    setSelectedEvent(null);
  }, [uri]);

  const visibleEvents = useMemo(
    () => events.filter((e) => !savedUids.has(e.uid)),
    [events, savedUids],
  );

  const createMutation = useCreateEvent(activeAccount!, calendars);

  const runImport = useCallback(
    async (input: CreateEventInput) => {
      try {
        await createMutation.mutateAsync(input);
        const nextSaved = new Set(savedUids);
        nextSaved.add(input.uid!);
        setSavedUids(nextSaved);
        const remaining = events.filter((e) => !nextSaved.has(e.uid));
        if (remaining.length === 0) {
          goBackOrHome(router);
        } else {
          setSelectedEvent(null);
        }
      } catch {
      }
    },
    [createMutation, events, router, savedUids],
  );

  const handleSubmit = useCallback(
    async (input: CreateEventInput) => {
      const uid = input.uid;
      if (
        uid &&
        activeAccount &&
        (await eventExists(activeAccount.id, input.calendarId, uid))
      ) {
        Alert.alert(t('import.duplicateTitle'), t('import.duplicateMessage'), [
          { text: t('common.cancel'), style: 'cancel' },
          {
            text: t('import.overwrite'),
            style: 'destructive',
            onPress: () => void runImport(input),
          },
        ]);
        return;
      }
      await runImport(input);
    },
    [activeAccount, runImport, t],
  );

  const putAll = useCallback(
    async (skipExisting: boolean, overwriteConsented = false, onlyUids?: string[]) => {
      if (!activeAccount || !targetCalendar) return;
      setImportingAll(true);
      const byUid = splitIcsByUid(originalIcs);
      const seen = new Set<string>();
      const pending = visibleEvents
        .map((event) => groupUidOf(event, byUid))
        .filter((uid): uid is string => {
          if (!uid || seen.has(uid)) return false;
          if (onlyUids && !onlyUids.includes(uid)) return false;
          seen.add(uid);
          return true;
        });
      // Server-side duplicates the local cache cannot know about (events
      // outside the sync horizon): collected separately from hard failures
      // so the user gets the overwrite choice instead of a generic error.
      const conflicts: string[] = [];
      const failed = await uploadIcsEvents(pending, async (uid) => {
        // Occurrences of this group already saved individually must not be
        // re-uploaded inside the group — the server would keep both the
        // standalone copy and the original override.
        const savedSlots = new Set<number>();
        for (const saved of savedUids) {
          if (saved.startsWith(`${uid}_occ_`)) {
            const slot = Number(saved.slice(uid.length + 5));
            if (Number.isFinite(slot)) savedSlots.add(slot);
          }
        }
        const stripped = stripOccurrencesFromGroupIcs(byUid.get(uid)!, savedSlots);
        if (stripped == null) return; // every occurrence of the group already saved
        const ics = stripped;
        // Explicit overwrite consent: replace unconditionally.
        if (overwriteConsented) {
          await putEvent(activeAccount, targetCalendar, uid, ics);
          return;
        }
        // Skip mode and unconsented-fresh mode must never overwrite: the
        // local cache is incomplete (events outside the sync horizon have no
        // local rows), so only the server can authoritatively tell a create
        // from a replacement. 412 means the resource exists server-side —
        // intended skip in skip mode, an overwrite decision otherwise.
        if (skipExisting && (await seriesExists(activeAccount.id, targetCalendar.id, uid))) return;
        try {
          await putEvent(activeAccount, targetCalendar, uid, ics, { ifNoneMatch: true });
        } catch (error) {
          if (error instanceof HttpError && error.status === 412) {
            if (!skipExisting) conflicts.push(uid);
            return;
          }
          throw error;
        }
      });
      await syncCalendarDelta(activeAccount, targetCalendar).catch(() => undefined);
      setImportingAll(false);
      if (conflicts.length > 0) {
        // These events exist on the server but were never cached locally, so
        // the up-front duplicate dialog could not see them. Overwriting
        // retries only the confirmed conflicts — successful creates and
        // failures stay out of it.
        Alert.alert(t('import.duplicateTitle'), t('import.duplicateAllMessage'), [
          { text: t('import.skipExisting'), style: 'cancel' },
          {
            text: t('import.overwrite'),
            style: 'destructive',
            onPress: () => void putAll(false, true, conflicts),
          },
        ]);
        return;
      }
      if (failed > 0) {
        Alert.alert(t('import.importAllFailedTitle'), t('import.importAllFailed', { count: failed, total: pending.length }));
        return;
      }
      goBackOrHome(router);
    },
    [activeAccount, originalIcs, router, savedUids, t, targetCalendar, visibleEvents],
  );

  const handleImportAll = useCallback(async () => {
    if (!activeAccount || !targetCalendar) return;
    const byUid = splitIcsByUid(originalIcs);
    const existing = await Promise.all(
      visibleEvents.map((event) => {
        const group = groupUidOf(event, byUid);
        // Series rows are stored as occurrences, so exact-uid checks miss them
        // entirely — detection must happen at series granularity, keyed by the
        // CalDAV resource identity the upload will use.
        return group
          ? seriesExists(activeAccount.id, targetCalendar.id, group)
          : eventExists(activeAccount.id, targetCalendar.id, event.uid);
      }),
    );
    if (!existing.some(Boolean)) {
      await putAll(false);
      return;
    }
    Alert.alert(t('import.duplicateTitle'), t('import.duplicateAllMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('import.skipExisting'), onPress: () => void putAll(true) },
      { text: t('import.overwrite'), style: 'destructive', onPress: () => void putAll(false, true) },
    ]);
  }, [activeAccount, putAll, t, targetCalendar, visibleEvents]);

  const singleEvent = events.length === 1 ? events[0] : null;
  useEffect(() => {
    if (singleEvent) setSelectedEvent(singleEvent);
  }, [singleEvent]);

  if (!activeAccount) {
    return (
      <ViewContainer>
        <SafeAreaView style={styles.flex}>
          <ScreenHeader title={t('import.title')} onBack={() => router.back()} />
          <Stack flex vAlign="center" hAlign="center" gap={16}>
            <Typography variant="body1" color="secondary">{t('import.errorNoAccount')}</Typography>
            <Button variant="primary" title={t('import.back')} onPress={() => router.back()} />
          </Stack>
        </SafeAreaView>
      </ViewContainer>
    );
  }

  if (loading) {
    return (
      <ViewContainer>
        <SafeAreaView style={styles.flex}>
          <ScreenHeader title={t('import.title')} onBack={() => router.back()} />
          <Stack flex vAlign="center" hAlign="center">
            <Spinner size="large" />
          </Stack>
        </SafeAreaView>
      </ViewContainer>
    );
  }

  if (error) {
    return (
      <ViewContainer>
        <SafeAreaView style={styles.flex}>
          <ScreenHeader title={t('import.title')} onBack={() => router.back()} />
          <Stack padding={20} gap={16} vAlign="center" hAlign="center">
            <Typography variant="body1" color="danger">{t(`import.${error}`)}</Typography>
            <Button variant="primary" title={t('import.retry')} onPress={reload} />
          </Stack>
        </SafeAreaView>
      </ViewContainer>
    );
  }

  if (visibleEvents.length === 0) {
    return (
      <ViewContainer>
        <SafeAreaView style={styles.flex}>
          <ScreenHeader title={t('import.title')} onBack={() => router.back()} />
          <Stack flex vAlign="center" hAlign="center" gap={16}>
            <Typography variant="body1" color="secondary">{t('import.noEventsFound')}</Typography>
            <Button variant="primary" title={t('import.back')} onPress={() => router.back()} />
          </Stack>
        </SafeAreaView>
      </ViewContainer>
    );
  }

  if (selectedEvent) {
    const { organizerEmail, organizerName } = resolveOrganizer(activeAccount);
    const importedEmail = selectedEvent.organizerEmail ?? organizerEmail;
    const importedName =
      extractOrganizerName(originalIcs, selectedEvent.uid) ?? organizerName;

    return (
      <ViewContainer>
        <SafeAreaView style={styles.flex}>
          <ScreenHeader
            title={t('import.importEvent')}
            onBack={() => (singleEvent ? router.back() : setSelectedEvent(null))}
            right={
              <IconButton
                glass
                round
                size={40}
                onPress={createMutation.isPending ? undefined : () => formRef.current?.submit()}
                accessibilityRole="button"
                accessibilityLabel={createMutation.isPending ? t('event.saving') : t('import.importEvent')}
              >
                {createMutation.isPending
                  ? <Spinner />
                  : <Check size={22} color={colors.primary} />}
              </IconButton>
            }
          />
          <EventForm
            ref={formRef}
            account={activeAccount}
            calendars={calendars}
            organizerEmail={importedEmail}
            organizerName={importedName}
            onSubmit={handleSubmit}
            initialValues={eventToFormValues(selectedEvent, originalIcs)}
          />
        </SafeAreaView>
      </ViewContainer>
    );
  }

  return (
    <ViewContainer>
      <SafeAreaView style={styles.flex}>
        <ScreenHeader title={t('import.title')} onBack={() => router.back()} />
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <Stack padding={20} gap={16}>
            <Typography variant="body1" color="secondary">
              {t('import.selectEvent')}
            </Typography>
            <List>
              {visibleEvents.map((event) => (
                <Item
                  key={event.uid}
                  title={event.summary || t('import.untitledEvent')}
                  description={formatEventDate(event)}
                  onPress={() => setSelectedEvent(event)}
                />
              ))}
            </List>
          </Stack>
        </ScrollView>
        <Stack padding={20} gap={12} style={[styles.footer, { borderTopColor: colors.border }]}>
          <Typography variant="body2" color="secondary">{t('event.calendar')}</Typography>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
            {writableCalendars.map((calendar) => (
              <Chip
                key={calendar.id}
                rounded
                active={targetCalendar?.id === calendar.id}
                activeColor={calendar.color}
                onPress={() => setTargetCalendarId(calendar.id)}
              >
                {calendar.displayName}
              </Chip>
            ))}
          </ScrollView>
          <Button
            variant="primary"
            testID="import-all"
            title={t('import.importAll', { count: visibleEvents.length })}
            loading={importingAll}
            disabled={!targetCalendar}
            onPress={() => void handleImportAll()}
          />
        </Stack>
      </SafeAreaView>
    </ViewContainer>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scrollContent: { paddingBottom: 8 },
  footer: { borderTopWidth: StyleSheet.hairlineWidth },
  chipRow: { gap: 8 },
});
