import { useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useEventByUid } from '@/database/useEventByUid';
import { useCalendars } from '@/hooks/useCalendars';
import { useAccounts } from '@/hooks/useAccounts';
import { useUpdateEvent } from '@/features/event/hooks/useMutateEvent';
import { resolveOrganizer } from '@/features/event/utils/organizer';
import { parseRrule } from '@/features/calendar/utils/parseRrule';
import { useAccountStore } from '@/stores/accountStore';
import { EventForm, type EventFormHandle } from '@/features/event/components/EventForm';
import { EventFormHeader } from '@/features/event/components/EventFormHeader';
import { useLeaveConfirmation } from '@/features/event/hooks/useLeaveConfirmation';
import {
  ViewContainer, Stack, Typography, Button, Spinner,
} from '@/ui/components';
import { goBackOrHome } from '@/utils/navigationGuard';
import type { CalendarEvent, CreateEventInput, RecurrenceEditScope } from '@/types';

export default function EditEventScreen() {
  const { uid, calendar, scope: scopeParam } = useLocalSearchParams<{ uid: string; calendar?: string; scope?: string }>();
  const router = useRouter();
  const { t } = useTranslation();
  const activeAccountId = useAccountStore((s) => s.activeAccountId);
  const accounts = useAccounts();
  const activeAccount = accounts.find((a) => a.id === activeAccountId) ?? null;
  const { data: calendars = [] } = useCalendars(activeAccount);

  const event = useEventByUid(activeAccountId, uid, calendar);

  const eventsLoading = event === undefined;

  const scope: RecurrenceEditScope =
    scopeParam === 'this' ? 'this'
    : scopeParam === 'thisAndFollowing' ? 'thisAndFollowing'
    : 'all';

  const updateMutation = useUpdateEvent(activeAccount!, calendars);
  const formRef = useRef<EventFormHandle>(null);
  const { setDirty, leaveAfterSave } = useLeaveConfirmation();
  const openedEventRef = useRef<CalendarEvent | null>(null);
  const [conflictCount, setConflictCount] = useState(0);
  const adoptedConflictRef = useRef(0);
  if (event && (!openedEventRef.current || adoptedConflictRef.current !== conflictCount)) {
    openedEventRef.current = event;
    adoptedConflictRef.current = conflictCount;
  }
  const openedEvent = openedEventRef.current;

  async function handleSubmit(input: CreateEventInput) {
    if (!activeAccount || !openedEventRef.current) return;
    const outcome = await updateMutation.mutateAsync({ event: openedEventRef.current, input, scope });
    if (outcome === 'saved') leaveAfterSave(() => goBackOrHome(router));
    else if (outcome === 'conflict') setConflictCount((count) => count + 1);
  }

  const isLoading = eventsLoading;

  if (isLoading || !activeAccount || calendars.length === 0) {
    return (
      <ViewContainer>
        <Stack flex vAlign="center" hAlign="center">
          <Spinner size="large" />
        </Stack>
      </ViewContainer>
    );
  }

  if (!openedEvent) {
    return (
      <ViewContainer>
        <Stack flex vAlign="center" hAlign="center" gap={16}>
          <Typography variant="body1" color="secondary">{t('event.eventNotFound')}</Typography>
          <Button variant="link" title={t('event.back')} onPress={() => goBackOrHome(router)} />
        </Stack>
      </ViewContainer>
    );
  }

  const { organizerEmail, organizerName } = resolveOrganizer(activeAccount);

  const initialValues = {
    summary: openedEvent.summary,
    calendarId: openedEvent.calendarId,
    allDay: openedEvent.allDay,
    dtstart: openedEvent.dtstart,
    dtend: openedEvent.dtend,
    description: openedEvent.description ?? '',
    location: openedEvent.location ?? '',
    attendees: openedEvent.attendees,
    alarms: openedEvent.alarms,
    rrule: parseRrule(openedEvent.rrule),
    hasUnreadableRule: !!openedEvent.rrule && !parseRrule(openedEvent.rrule),
    transp: openedEvent.transp,
    status: openedEvent.status,
  };

  const scopeLabel =
    scope === 'this' ? t('event.scopeThisOccurrence')
    : scope === 'thisAndFollowing' ? t('event.scopeThisAndFollowing')
    : undefined;

  return (
    <ViewContainer centered>
      <SafeAreaView edges={['top', 'left', 'right']} style={styles.flex}>
        <EventFormHeader
          subtitle={scopeLabel}
          saveLabel={t('event.updateEvent')}
          saving={updateMutation.isPending}
          onClose={() => goBackOrHome(router)}
          onSave={() => formRef.current?.submit()}
        />
        <EventForm
          ref={formRef}
          calendars={calendars}
          organizerEmail={organizerEmail}
          organizerName={organizerName}
          onSubmit={handleSubmit}
          onDirtyChange={setDirty}
          hideRecurrence={scope === 'this'}
          initialValues={initialValues}
          disableCalendarChange={openedEvent.isRecurring}
          account={activeAccount}
        />
      </SafeAreaView>
    </ViewContainer>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
});
