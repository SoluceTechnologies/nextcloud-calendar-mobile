import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import Reanimated, { FadeIn, FadeInRight, FadeOutRight } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useAccounts } from '@/hooks/useAccounts';
import { useCalendars } from '@/hooks/useCalendars';
import { useAccountStore } from '@/stores/accountStore';
import { useCreateEvent } from '@/features/event/hooks/useMutateEvent';
import { useImportIcs } from '@/features/event/hooks/useImportIcs';
import { resolveOrganizer } from '@/features/event/utils/organizer';
import {
  eventToFormValues,
  uploadIcsEvents,
} from '@/features/event/utils/icsImport';
import { eventExists } from '@/database/eventWrites';
import { syncCalendarDelta } from '@/database/sync';
import { putEvent } from '@/services/nextcloud/caldav';
import { HttpError } from '@/services/shared/errors';
import { useSettingsStore } from '@/stores/settingsStore';
import { defaultWritableCalendarId, isWritableCalendar } from '@/utils/calendars';
import { goBackOrHome } from '@/utils/navigationGuard';
import { EventForm, type EventFormHandle } from '@/features/event/components/EventForm';
import { EventFormHeader } from '@/features/event/components/EventFormHeader';
import { ImportEventList } from '@/features/event/components/ImportEventList';
import { useLeaveConfirmation } from '@/features/event/hooks/useLeaveConfirmation';
import {
  ViewContainer,
  Stack,
  Typography,
  Button,
  Spinner,
  ScreenHeader,
} from '@/ui/components';
import type { CalendarEvent, CreateEventInput } from '@/types';

const TRANSITION_MS = 200;

interface Props {
  uri: string;
}

export function IcsImportScreen({ uri }: Props) {
  const { t } = useTranslation();
  const router = useRouter();
  const formRef = useRef<EventFormHandle>(null);
  const { loading, error, events, originalIcs, icsByUid, reload } = useImportIcs(uri);

  const activeAccountId = useAccountStore((s) => s.activeAccountId);
  const accounts = useAccounts();
  const activeAccount = accounts.find((a) => a.id === activeAccountId) ?? null;
  const { data: calendars = [] } = useCalendars(activeAccount);

  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const openEvent = selectedEvent ?? (events.length === 1 ? events[0] : null);
  const backToList = useCallback(() => setSelectedEvent(null), []);
  const { setDirty, leaveAfterSave, confirmLeave } = useLeaveConfirmation(selectedEvent ? backToList : undefined);
  const reduceMotion = useSettingsStore((state) => state.reduceMotion);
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

  const formValues = useMemo(
    () => (openEvent ? {
      ...eventToFormValues(openEvent, icsByUid.get(openEvent.uid) ?? originalIcs),
      calendarId: targetCalendar?.id,
    } : undefined),
    [openEvent, icsByUid, originalIcs, targetCalendar?.id],
  );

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
      if ((await createMutation.mutateAsync(input)) !== 'saved') return;
      const nextSaved = new Set(savedUids).add(input.uid!);
      setSavedUids(nextSaved);
      if (events.every(({ uid }) => nextSaved.has(uid))) {
        leaveAfterSave(() => goBackOrHome(router));
      } else {
        setSelectedEvent((current) => (current?.uid === input.uid ? null : current));
      }
    },
    [leaveAfterSave, createMutation, events, router, savedUids],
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
            onPress: () => void runImport({ ...input, imported: input.imported && { ...input.imported, overwrite: true } }),
          },
        ]);
        return;
      }
      await runImport(input);
    },
    [activeAccount, runImport, t],
  );

  const putAll = useCallback(
    async (existing: 'keep' | 'overwrite') => {
      if (!activeAccount || !targetCalendar) return;
      setImportingAll(true);
      const pending = visibleEvents.filter((event) => icsByUid.has(event.uid));
      const failed = await uploadIcsEvents(pending.map((event) => event.uid), async (uid) => {
        if (existing === 'keep' && (await eventExists(activeAccount.id, targetCalendar.id, uid))) return;
        try {
          await putEvent(activeAccount, targetCalendar, uid, icsByUid.get(uid)!, { onlyIfNew: existing === 'keep' });
        } catch (error) {
          if (!(error instanceof HttpError && error.status === 412)) throw error;
        }
      });
      await syncCalendarDelta(activeAccount, targetCalendar).catch(() => undefined);
      setImportingAll(false);
      if (failed > 0) {
        Alert.alert(t('import.importAllFailedTitle'), t('import.importAllFailed', { count: failed, total: pending.length }));
        return;
      }
      goBackOrHome(router);
    },
    [activeAccount, icsByUid, router, t, targetCalendar, visibleEvents],
  );

  const handleImportAll = useCallback(async () => {
    if (!activeAccount || !targetCalendar) return;
    const existing = await Promise.all(
      visibleEvents.map((event) => eventExists(activeAccount.id, targetCalendar.id, event.uid)),
    );
    if (!existing.some(Boolean)) {
      await putAll('keep');
      return;
    }
    Alert.alert(t('import.duplicateTitle'), t('import.duplicateAllMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('import.skipExisting'), onPress: () => void putAll('keep') },
      { text: t('import.overwrite'), style: 'destructive', onPress: () => void putAll('overwrite') },
    ]);
  }, [activeAccount, putAll, t, targetCalendar, visibleEvents]);

  const close = () => goBackOrHome(router);

  let form = null;
  if (activeAccount && !loading && !error && openEvent) {
    const { organizerEmail, organizerName } = resolveOrganizer(activeAccount);
    form = (
      <ViewContainer centered>
        <SafeAreaView style={styles.flex}>
          <EventFormHeader
            subtitle={t('import.importEvent')}
            saveLabel={t('import.importEvent')}
            saving={createMutation.isPending}
            onClose={() => (selectedEvent ? confirmLeave(backToList) : close())}
            onSave={() => formRef.current?.submit()}
          />
          <EventForm
            ref={formRef}
            account={activeAccount}
            calendars={calendars}
            organizerEmail={organizerEmail}
            organizerName={organizerName}
            onSubmit={handleSubmit}
            onDirtyChange={setDirty}
            initialValues={formValues}
          />
        </SafeAreaView>
      </ViewContainer>
    );
    if (!selectedEvent) return form;
  }

  const back = { title: t('import.back'), onPress: close };
  const notice = !activeAccount
    ? { text: t('import.errorNoAccount'), button: back }
    : error
      ? { text: t(`import.${error}`), button: { title: t('import.retry'), onPress: reload } }
      : events.length === 0
        ? { text: t('import.noEventsFound'), button: back }
        : null;

  let body = (
    <>
      <ImportEventList
        events={visibleEvents}
        onSelect={setSelectedEvent}
        calendars={writableCalendars}
        targetCalendar={targetCalendar}
        onCalendarChange={setTargetCalendarId}
      />
      <Stack padding={[16, 12]}>
        <Button
          variant="primary"
          testID="import-all"
          title={t('import.importAll', { count: visibleEvents.length })}
          loading={importingAll}
          disabled={!targetCalendar}
          onPress={() => void handleImportAll()}
        />
      </Stack>
    </>
  );
  if (activeAccount && loading) {
    body = <Stack flex vAlign="center" hAlign="center"><Spinner size="large" /></Stack>;
  } else if (notice) {
    body = (
      <Stack flex padding={20} vAlign="center" hAlign="center" gap={16}>
        <Typography variant="body1" color={activeAccount && error ? 'danger' : 'secondary'} align="center">{notice.text}</Typography>
        <Button variant="primary" {...notice.button} />
      </Stack>
    );
  }

  return (
    <View style={styles.flex}>
      <ViewContainer
        centered
        accessibilityElementsHidden={!!form}
        importantForAccessibility={form ? 'no-hide-descendants' : 'auto'}
      >
        <SafeAreaView style={styles.flex}>
          <ScreenHeader title={t('import.title')} onBack={close} />
          <Reanimated.View
            key={loading ? 'loading' : 'ready'}
            style={styles.flex}
            entering={reduceMotion ? undefined : FadeIn.duration(TRANSITION_MS)}
          >
            {body}
          </Reanimated.View>
        </SafeAreaView>
      </ViewContainer>
      {form ? (
        <Reanimated.View
          style={StyleSheet.absoluteFill}
          entering={reduceMotion ? undefined : FadeInRight.duration(TRANSITION_MS)}
          exiting={reduceMotion ? undefined : FadeOutRight.duration(TRANSITION_MS)}
        >
          {form}
        </Reanimated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
});
