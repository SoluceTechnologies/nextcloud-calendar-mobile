import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, ScrollView, StyleSheet, TextInput, View, type LayoutChangeEvent } from 'react-native';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import { useTheme } from 'expo-router';
import { AlignLeft, CalendarDays, Clock, EyeOff, Info, MapPin, SlidersHorizontal } from 'lucide-react-native';

import { dedupeAttendees } from '@/utils/attendees';
import { requestAlertPermission } from '@/features/notifications/scheduleAlerts';
import { useSettingsStore } from '@/stores/settingsStore';
import { defaultWritableCalendarId, isWritableCalendar } from '@/utils/calendars';
import { List, Select, Toggle, Typography, type SelectOption } from '@/ui/components';
import type {
  Account, Attendee, CalendarMeta, CreateEventInput, EventStatus, EventTransp, ImportedEvent, RecurrenceRule, TalkRoomType,
} from '@/types';

import { AlertPicker } from './AlertPicker';
import { AttendeesField, pendingAttendee } from './AttendeesField';
import { DateTimeRow } from './DateTimeRow';
import { FormRow, FormTextRow } from './FormRow';
import { RecurrencePicker } from './RecurrencePicker';
import { TalkToggle, useTalkEnabled } from './TalkToggle';

export interface InitialValues {
  summary?: string;
  calendarId?: string;
  allDay?: boolean;
  dtstart?: Date;
  dtend?: Date;
  description?: string;
  location?: string;
  attendees?: Attendee[];
  rrule?: RecurrenceRule;
  hasUnreadableRule?: boolean;
  alarms?: number[];
  uid?: string;
  imported?: ImportedEvent;
  transp?: EventTransp;
  status?: EventStatus;
}

interface Props {
  calendars: CalendarMeta[];
  defaultDate?: Date;
  organizerEmail: string;
  organizerName: string;
  onSubmit: (input: CreateEventInput) => void;
  onDirtyChange?: (dirty: boolean) => void;
  initialValues?: InitialValues;
  disableCalendarChange?: boolean;
  hideRecurrence?: boolean;
  autoFocusTitle?: boolean;
  account?: Pick<Account, 'id' | 'baseUrl' | 'username' | 'appPassword'> | null;
}

export interface EventFormHandle {
  submit: () => void;
}

const HOUR_MS = 3_600_000;

type FieldKey = 'title' | 'when' | 'calendar' | 'location' | 'attendee' | 'description';

export const EventForm = forwardRef<EventFormHandle, Props>(function EventForm({
  calendars, defaultDate, organizerEmail, organizerName, onSubmit, onDirtyChange,
  initialValues, disableCalendarChange = false, hideRecurrence = false, autoFocusTitle = false, account,
}: Props, ref) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const talkEnabled = useTalkEnabled();

  const writableCalendars = useMemo(() => calendars.filter(isWritableCalendar), [calendars]);
  const storedDefault = useSettingsStore((state) =>
    account ? state.defaultCalendarByAccount[account.id] : undefined,
  );

  const [summary, setSummary] = useState(initialValues?.summary ?? '');
  const [calendarId, setCalendarId] = useState(
    initialValues?.calendarId ?? defaultWritableCalendarId(writableCalendars, storedDefault),
  );
  const [allDay, setAllDay] = useState(initialValues?.allDay ?? false);
  const [dtstart, setDtstart] = useState(initialValues?.dtstart ?? defaultDate ?? new Date());
  const [dtend, setDtend] = useState(
    initialValues?.dtend ?? dayjs(defaultDate ?? undefined).add(1, 'hour').toDate(),
  );
  const [description, setDescription] = useState(initialValues?.description ?? '');
  const [location, setLocation] = useState(initialValues?.location ?? '');
  const [withTalkRoom, setWithTalkRoom] = useState(false);
  const [talkRoomType, setTalkRoomType] = useState<TalkRoomType>('private');
  const [attendees, setAttendees] = useState<Attendee[]>(initialValues?.attendees ?? []);
  const [pendingEmail, setPendingEmail] = useState('');
  const [rrule, setRrule] = useState<RecurrenceRule | undefined>(initialValues?.rrule);
  const [alarms, setAlarms] = useState<number[] | undefined>(initialValues?.alarms);
  const [transp, setTransp] = useState<EventTransp>(initialValues?.transp ?? 'opaque');
  const [status, setStatus] = useState<EventStatus>(initialValues?.status ?? 'confirmed');
  const [showMore, setShowMore] = useState(transp !== 'opaque' || status !== 'confirmed');
  const [titleError, setTitleError] = useState<string>();
  const [calendarError, setCalendarError] = useState<string>();
  const [endError, setEndError] = useState<string>();

  const content = JSON.stringify([
    summary, calendarId, allDay, dtstart, dtend, description, location, withTalkRoom, attendees, pendingEmail, rrule, alarms, transp, status,
  ]);
  const initialContent = useRef(content);
  const isDirty = content !== initialContent.current;
  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => onDirtyChange?.(false);
  }, [isDirty, onDirtyChange]);

  const scrollRef = useRef<ScrollView>(null);
  const offsets = useRef<Partial<Record<FieldKey, number>>>({});
  const scrollToField = useCallback((key: FieldKey) => {
    const offset = offsets.current[key];
    if (offset !== undefined) scrollRef.current?.scrollTo({ y: Math.max(0, offset - 80), animated: true });
  }, []);
  const focusAttendees = useCallback(() => scrollToField('attendee'), [scrollToField]);
  const measure = (...keys: FieldKey[]) => ({ nativeEvent }: LayoutChangeEvent) => {
    for (const key of keys) offsets.current[key] = nativeEvent.layout.y;
  };

  const latest = useRef({ dtstart, dtend, allDay });
  latest.current = { dtstart, dtend, allDay };
  const hasDates = useRef(!!initialValues);

  const changeStart = useCallback((start: Date) => {
    const { dtstart: previous, dtend: end, allDay: wholeDay } = latest.current;
    const followsStart = !hasDates.current || dayjs(end).isBefore(start, 'day');
    hasDates.current = true;
    setDtstart(start);
    setDtend(wholeDay
      ? followsStart ? start : end
      : new Date(start.getTime() + (end > previous ? end.getTime() - previous.getTime() : HOUR_MS)));
    setEndError(undefined);
  }, []);

  const changeEnd = useCallback((end: Date) => {
    const { dtstart: start, dtend: previous, allDay: wholeDay } = latest.current;
    hasDates.current = true;
    const isInvalid = wholeDay ? dayjs(end).isBefore(start, 'day') : end <= start;
    const cameBackToStartDay = !wholeDay && dayjs(end).isSame(start, 'day') && !dayjs(end).isSame(previous, 'day');
    setDtend(isInvalid ? (wholeDay ? start : new Date(start.getTime() + HOUR_MS)) : end);
    setEndError(isInvalid && !cameBackToStartDay ? t('event.errorEndAfterStart') : undefined);
  }, [t]);

  const changeAllDay = (wholeDay: boolean) => {
    setAllDay(wholeDay);
    if (!wholeDay && dtend <= dtstart) setDtend(new Date(dtstart.getTime() + HOUR_MS));
    setEndError(undefined);
  };

  function handleSubmit() {
    Keyboard.dismiss();
    setTitleError(undefined);
    setCalendarError(undefined);
    if (!summary.trim()) {
      setTitleError(t('event.errorTitleRequired'));
      scrollToField('title');
      return;
    }
    if (!calendarId) {
      setCalendarError(t('event.errorSelectCalendar'));
      scrollToField('calendar');
      return;
    }
    if (allDay ? dayjs(dtend).isBefore(dtstart, 'day') : dtend <= dtstart) {
      setEndError(t('event.errorEndAfterStart'));
      scrollToField('when');
      return;
    }
    const { timedAlerts, allDayAlerts } = useSettingsStore.getState();
    const effectiveAlarms = alarms ?? (allDay ? allDayAlerts : timedAlerts);
    if (effectiveAlarms.length > 0) void requestAlertPermission();

    const pending = pendingAttendee(pendingEmail);
    onSubmit({
      summary: summary.trim(), calendarId, dtstart, dtend, allDay,
      description, location, withTalkRoom,
      attendees: pending ? dedupeAttendees([...attendees, pending]) : attendees, talkRoomType,
      organizerEmail, organizerName, rrule, alarms, transp, status,
      uid: initialValues?.uid,
      imported: initialValues?.imported,
    });
  }

  useImperativeHandle(ref, () => ({ submit: handleSubmit }));

  const selectedCalendar = calendars.find((calendar) => calendar.id === calendarId);
  const isReadOnly = selectedCalendar?.isReadOnly ?? false;

  const calendarLocked = disableCalendarChange || writableCalendars.length === 0;
  const calendarHint = disableCalendarChange ? t('event.calendarLockedRecurring') : undefined;
  const calendarProblem = calendarError ?? (writableCalendars.length === 0 ? t('event.noWritableCalendars') : undefined);

  const calendarOptions = useMemo<SelectOption<string>[]>(() => writableCalendars.map((calendar) => ({
    value: calendar.id,
    label: calendar.displayName,
    leading: () => <View style={[styles.dot, { backgroundColor: calendar.color }]} />,
  })), [writableCalendars]);

  const availabilityOptions: SelectOption<EventTransp>[] = [
    { value: 'opaque', label: t('event.availabilityBusy') },
    { value: 'transparent', label: t('event.availabilityFree') },
  ];
  const statusOptions: SelectOption<EventStatus>[] = [
    { value: 'confirmed', label: t('event.statusConfirmed') },
    { value: 'tentative', label: t('event.statusTentative') },
    { value: 'cancelled', label: t('event.statusCancelled') },
  ];
  const labelOf = <T,>(options: SelectOption<T>[], value: T) => options.find((option) => option.value === value)?.label;

  return (
    <KeyboardAvoidingView style={styles.fill} behavior="padding">
      <ScrollView
        ref={scrollRef}
        style={styles.fill}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="none"
        contentInsetAdjustmentBehavior="automatic"
      >
        <View onLayout={measure('title')}>
          <TextInput
            testID="event-form-title"
            value={summary}
            onChangeText={(text) => { setSummary(text.replace(/\s*\n\s*/g, ' ')); setTitleError(undefined); }}
            placeholder={t('event.titlePlaceholder')}
            placeholderTextColor={colors.textTertiary}
            accessibilityLabel={t('event.titleLabel')}
            autoFocus={autoFocusTitle}
            multiline
            submitBehavior="blurAndSubmit"
            returnKeyType="done"
            style={[styles.title, { color: colors.text }]}
          />
          {titleError ? (
            <Typography testID="event-form-title-error" variant="caption" color="danger" accessibilityLiveRegion="polite" style={styles.titleError}>
              {titleError}
            </Typography>
          ) : null}
        </View>

        <View onLayout={measure('calendar')}>
          <List>
            <Select
              testID="event-form-calendar"
              value={calendarId}
              options={calendarOptions}
              onChange={(id) => { setCalendarId(id); setCalendarError(undefined); }}
              accessibilityLabel={[t('event.calendar'), selectedCalendar?.displayName, calendarHint, calendarProblem].filter(Boolean).join(', ')}
              disabled={calendarLocked}
              trigger={
                <FormRow
                  icon={<CalendarDays color={selectedCalendar?.color} />}
                  label={selectedCalendar?.displayName ?? t('event.calendar')}
                  opensMenu
                  disabled={calendarLocked}
                  hint={calendarHint}
                  error={calendarProblem}
                />
              }
            />
          </List>
        </View>

        <View onLayout={measure('when')}>
          <List>
            <FormRow
              icon={<Clock />}
              label={t('event.allDay')}
              trailing={
                <Toggle
                  testID="event-form-all-day"
                  accessibilityLabel={t('event.allDay')}
                  value={allDay}
                  onValueChange={changeAllDay}
                />
              }
            />
            <DateTimeRow testID="event-form-start" label={t('event.start')} value={dtstart} allDay={allDay} onChange={changeStart} />
            <DateTimeRow testID="event-form-end" label={t('event.end')} value={dtend} allDay={allDay} error={endError} onChange={changeEnd} />
            {hideRecurrence ? null : (
              <RecurrencePicker
                value={rrule}
                onChange={setRrule}
                dtstart={dtstart}
                allDay={allDay}
                hasUnreadableRule={initialValues?.hasUnreadableRule}
              />
            )}
          </List>
        </View>

        <View onLayout={measure('location', 'attendee')}>
          <List>
            <FormTextRow
              testID="event-form-location"
              icon={<MapPin />}
              label={t('event.location')}
              value={location}
              onChangeText={setLocation}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              autoComplete="off"
              textContentType="none"
              onFocus={() => scrollToField('location')}
            />
            <AttendeesField attendees={attendees} onChange={setAttendees} account={account} pendingEmail={pendingEmail} onPendingEmailChange={setPendingEmail} onInputFocus={focusAttendees} />
            {talkEnabled ? (
              <TalkToggle value={withTalkRoom} onChange={setWithTalkRoom} roomType={talkRoomType} onRoomTypeChange={setTalkRoomType} />
            ) : null}
          </List>
        </View>

        <View onLayout={measure('description')}>
          <List>
            <FormTextRow
              testID="event-form-description"
              icon={<AlignLeft />}
              label={t('event.description')}
              value={description}
              onChangeText={setDescription}
              multiline
              style={styles.description}
              onFocus={() => scrollToField('description')}
            />
            <AlertPicker value={alarms} allDay={allDay} onChange={setAlarms} />
          </List>
        </View>

        <List>
          <FormRow
            testID="event-form-more"
            icon={<SlidersHorizontal />}
            label={t('event.moreOptions')}
            expanded={showMore}
            onPress={() => setShowMore((open) => !open)}
          />
          {showMore ? (
            <Select
              testID="event-form-availability"
              value={transp}
              options={availabilityOptions}
              onChange={setTransp}
              accessibilityLabel={`${t('event.availability')}, ${labelOf(availabilityOptions, transp)}`}
              disabled={isReadOnly}
              trigger={<FormRow icon={<EyeOff />} label={t('event.availability')} value={labelOf(availabilityOptions, transp)} opensMenu disabled={isReadOnly} />}
            />
          ) : null}
          {showMore ? (
            <Select
              testID="event-form-status"
              value={status}
              options={statusOptions}
              onChange={setStatus}
              accessibilityLabel={`${t('event.status')}, ${labelOf(statusOptions, status)}`}
              disabled={isReadOnly}
              trigger={<FormRow icon={<Info />} label={t('event.status')} value={labelOf(statusOptions, status)} opensMenu disabled={isReadOnly} />}
            />
          ) : null}
        </List>
      </ScrollView>
    </KeyboardAvoidingView>
  );
});

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 40, gap: 12 },
  title: { fontSize: 26, fontWeight: '700', marginHorizontal: 4, paddingHorizontal: 0, paddingVertical: 10 },
  titleError: { paddingHorizontal: 4, paddingBottom: 4 },
  description: { minHeight: 88, textAlignVertical: 'top' },
  dot: { width: 14, height: 14, borderRadius: 7 },
});
