import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, ScrollView, Alert, Text, Linking, ActionSheetIOS, Platform } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { haptic } from '@/utils/haptics';
import {
  Pencil, Clock, CalendarDays, MapPin, Video, Repeat, Trash2, Copy, Check, Bell,
  Navigation, Plus, Ban, Info, EyeOff, Ellipsis, ListTodo, SquareCheck,
} from 'lucide-react-native';
import { useLocalSearchParams, useNavigation, useRouter, useTheme } from 'expo-router';
import dayjs from 'dayjs';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import { useTranslation } from 'react-i18next';
import { useEventByUid } from '@/database/useEventByUid';
import { parseRrule } from '@/features/calendar/utils/parseRrule';
import { formatRecurrenceRule } from '@/features/event/utils/recurrencePattern';
import { useCalendars } from '@/hooks/useCalendars';
import { useAccounts } from '@/hooks/useAccounts';
import { useDeleteEvent, useDuplicateEvent } from '@/features/event/hooks/useMutateEvent';
import { useToggleTask } from '@/features/event/hooks/useMutateTask';
import { useEventLocation } from '@/features/map/hooks/useEventLocation';
import { EventMapPreview, EventMapSheet } from '@/features/map/components';
import { openMaps } from '@/features/map/utils/mapLinks';
import { useAccountStore } from '@/stores/accountStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useTimeFormat } from '@/hooks/useTimeFormat';
import {
  ViewContainer, Stack, Typography, Button, Chip, Icon, List, Item,
  SectionHeader, Avatar, Spinner, ScreenHeader,
  IconButton,
} from '@/ui/components';
import type { EventAttachment, RecurrenceEditScope } from '@/types';
import { openTalkRoom, promptTalkRoomOpen } from '@/features/event/utils/openTalkRoom';
import {
  attachmentDisplayName,
  attachmentIcon,
  formatBytes,
  isOpenableAttachment,
  openAttachment,
  pickDeviceAttachment,
} from '@/features/event/utils/attachments';
import { useEventAttachments } from '@/features/event/hooks/useEventAttachments';
import { fileDavUrl, isOwnDavFile } from '@/services/nextcloud/files';
import { isOwnFileRef, publicShareToken } from '@/services/nextcloud/fileLinks';
import { DavFilePicker } from '@/features/event/components/DavFilePicker';
import { askRecurrenceScope, type RecurrenceScopeStrings } from '@/features/event/recurrenceScope';
import { decideMoveEventScope } from '@/features/calendar/utils/moveEventScope';
import {
  TIMED_ALERTS, ALL_DAY_ALERTS, ALL_DAY_HOUR, timedAlertLabelKey, allDayAlertLabelKey,
  alertMinutesLabel,
  type TimedAlert, type AllDayAlert,
} from '@/features/notifications/alerts';
import { goBackOrHome } from '@/utils/navigationGuard';
import { linkify } from '@/utils/linkify';

dayjs.extend(localizedFormat);

export default function EventDetailScreen() {
  const { uid } = useLocalSearchParams<{ uid: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const { t, i18n } = useTranslation();
  const activeAccountId = useAccountStore((s) => s.activeAccountId);
  const accounts = useAccounts();
  const activeAccount = accounts.find((a) => a.id === activeAccountId) ?? null;
  const { data: calendars = [] } = useCalendars(activeAccount);

  const event = useEventByUid(activeAccountId, uid);
  const talkOpenMode = useSettingsStore((s) => s.talkOpenMode);
  const { formatTime } = useTimeFormat();

  const navigation = useNavigation();
  useEffect(() => {
    const state = navigation.getState();
    if (!state || state.type !== 'stack') return;
    const routes = state.routes;
    const top = routes.length - 1;
    if (top < 1) return;
    const topName = routes[top]?.name;
    const hasDuplicateBelow = routes.slice(0, top).some((r) => r.name === topName);
    if (!hasDuplicateBelow) return;
    navigation.reset({ index: 1, routes: [routes[0], routes[top]] } as Parameters<typeof navigation.reset>[0]);
  }, [navigation]);

  const calendar = calendars.find((c) => c.id === event?.calendarId);
  const deleteMutation = useDeleteEvent(activeAccount!);
  const duplicateMutation = useDuplicateEvent(activeAccount!, calendars);
  const toggleTaskMutation = useToggleTask(activeAccount!);
  const attachments = useEventAttachments(activeAccount, event, calendar);

  const canEdit = !calendar?.isReadOnly && !calendar?.isSubscribed && !event?.isTask;
  const canToggleTask = !!event?.isTask && !event?.isRecurring && !calendar?.isReadOnly && !calendar?.isSubscribed;
  const eventsLoading = event === undefined;

  const [copied, setCopied] = useState(false);
  const [mapVisible, setMapVisible] = useState(false);
  const copyResetRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(copyResetRef.current), []);

  const { coordinates, isVirtual } = useEventLocation(event?.location, event?.talkUrl, event?.geo);

  const handleCopyLocation = useCallback(async () => {
    if (!event?.location) return;
    await Clipboard.setStringAsync(event.location);
    haptic();
    setCopied(true);
    clearTimeout(copyResetRef.current);
    copyResetRef.current = setTimeout(() => setCopied(false), 1500);
  }, [event?.location]);

  const handleOpenMaps = useCallback(async () => {
    if (!event?.location) return;
    await openMaps(event.location, coordinates?.lat, coordinates?.lon);
  }, [event?.location, coordinates]);

  const pickDeviceFile = useCallback(async () => {
    const file = await pickDeviceAttachment();
    if (file) await attachments.add(file);
  }, [attachments]);

  const [davPickerOpen, setDavPickerOpen] = useState(false);

  const handleAddAttachment = useCallback(() => {
    // The DAV picker needs a davUserId to build paths — older accounts may
    // not have one, so the Nextcloud source is only offered when present.
    Alert.alert(
      t('event.addAttachment'),
      undefined,
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('event.attachFromDevice'),
          onPress: () => void pickDeviceFile(),
        },
        ...(activeAccount?.davUserId
          ? [{
              text: t('event.attachFromNextcloud'),
              onPress: () => setDavPickerOpen(true),
            }]
          : []),
      ],
    );
  }, [pickDeviceFile, activeAccount?.davUserId, t]);

  const handleRemoveAttachment = useCallback((att: EventAttachment) => {
    const deletable =
      !!activeAccount &&
      (isOwnDavFile(activeAccount, att) || isOwnFileRef(activeAccount, att));
    const revocable =
      !!activeAccount && !!att.uri && !!publicShareToken(activeAccount, att.uri);
    Alert.alert(
      t('event.attachmentRemove'),
      deletable
        ? t('event.attachmentRemoveConfirmDeletable')
        : revocable
          ? t('event.attachmentRemoveConfirmShare')
          : t('event.attachmentRemoveConfirm'),
      deletable
        ? [
            { text: t('common.cancel'), style: 'cancel' },
            {
              text: t('event.attachmentRemove'),
              onPress: () => void attachments.remove(att),
            },
            {
              text: t('event.attachmentRemoveAndDelete'),
              style: 'destructive',
              onPress: () => void attachments.remove(att, { deleteFile: true }),
            },
          ]
        : revocable
          ? [
              { text: t('common.cancel'), style: 'cancel' },
              {
                text: t('event.attachmentRemove'),
                onPress: () => void attachments.remove(att),
              },
              {
                text: t('event.attachmentRemoveAndRevoke'),
                style: 'destructive',
                onPress: () =>
                  void attachments.remove(att, { revokeShare: true }),
              },
            ]
          : [
              { text: t('common.cancel'), style: 'cancel' },
              {
                text: t('event.attachmentRemove'),
                style: 'destructive',
                onPress: () => void attachments.remove(att),
              },
            ],
    );
  }, [attachments, activeAccount, t]);

  const recurrenceScopeStrings: RecurrenceScopeStrings = {
    message: t('event.recurrenceScopeMessage'),
    thisOnly: t('event.scopeThisOnly'),
    thisAndFollowing: t('event.scopeThisAndFollowingBtn'),
    all: t('event.scopeAllEvents'),
    cancel: t('common.cancel'),
  };

  function handleEdit() {
    if (!event) return;
    const decision = decideMoveEventScope(event);
    if (decision.kind === 'commit') {
      if (decision.scope === 'this') {
        router.push({ pathname: `/event/edit/${uid}`, params: { scope: 'this' } });
      } else {
        router.push(`/event/edit/${uid}`);
      }
      return;
    }
    askRecurrenceScope(t('event.editEvent'), recurrenceScopeStrings, (scope) => {
      router.push({ pathname: `/event/edit/${uid}`, params: { scope } });
    });
  }

  function handleDelete() {
    if (!event) return;

    const doDelete = (scope: RecurrenceEditScope) => {
      Alert.alert(
        t('event.deleteEvent'),
        scope === 'all' && event.isRecurring
          ? t('event.deleteAllMsg')
          : scope === 'thisAndFollowing'
          ? t('event.deleteThisAndFollowingMsg')
          : t('event.deleteConfirmMsg'),
        [
          { text: t('common.cancel'), style: 'cancel' },
          {
            text: t('event.delete'), style: 'destructive',
            onPress: async () => {
              await deleteMutation.mutateAsync({ event, scope });
              goBackOrHome(router);
            },
          },
        ]
      );
    };

    if (event.isRecurring) {
      askRecurrenceScope(t('event.deleteEvent'), recurrenceScopeStrings, doDelete);
    } else {
      doDelete('all');
    }
  }

  async function handleDuplicate() {
    if (!event) return;
    await duplicateMutation.mutateAsync({ event });
    const copyUid = duplicateMutation.getDuplicatedUid();
    if (copyUid) router.push(`/event/${encodeURIComponent(copyUid)}`);
  }

  function handleMoreActions() {
    const duplicateLabel = t('event.duplicateEvent');
    const cancelLabel = t('common.cancel');
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { options: [duplicateLabel, cancelLabel], cancelButtonIndex: 1 },
        (buttonIndex) => {
          if (buttonIndex === 0) void handleDuplicate();
        },
      );
      return;
    }
    Alert.alert(event?.summary ?? '', undefined, [
      { text: duplicateLabel, onPress: () => void handleDuplicate() },
      { text: cancelLabel, style: 'cancel' },
    ]);
  }

  const recurrenceLabel = useMemo(() => {
    if (!event?.rrule || !event?.dtstart) return null;
    const rule = parseRrule(event.rrule);
    if (!rule) return null;
    return formatRecurrenceRule(rule, event.dtstart, t, i18n.language);
  }, [event?.rrule, event?.dtstart, t, i18n.language]);

  const descriptionParts = useMemo(
    () => (event?.description ? linkify(event.description) : []),
    [event?.description],
  );

  const isLoading = eventsLoading;

  if (isLoading) {
    return (
      <ViewContainer>
        <Stack flex vAlign="center" hAlign="center">
          <Spinner size="large" />
        </Stack>
      </ViewContainer>
    );
  }

  if (!event) {
    if (deleteMutation.isPending) {
      return (
        <ViewContainer>
          <Stack flex vAlign="center" hAlign="center">
            <Spinner size="large" />
          </Stack>
        </ViewContainer>
      );
    }
    return (
      <ViewContainer>
        <Stack flex vAlign="center" hAlign="center" gap={16}>
          <Typography variant="body1" color="secondary">{t('event.eventNotFound')}</Typography>
          <Button variant="link" title={t('event.back')} onPress={() => goBackOrHome(router)} />
        </Stack>
      </ViewContainer>
    );
  }

  const timeStr = event.allDay
    ? (dayjs(event.dtstart).isSame(event.dtend, 'day')
        ? t('event.allDayTime')
        : `${dayjs(event.dtstart).format('ll')} – ${dayjs(event.dtend).format('ll')}`)
    : `${dayjs(event.dtstart).format('ll')} ${formatTime(event.dtstart)} – ${formatTime(event.dtend)}`;

  const reminderLabel = (() => {
    if (event.alarms === undefined || event.alarms.length === 0) return null;
    const labels = event.alarms.map((m) => {
      if (event.allDay) {
        const days = (m + ALL_DAY_HOUR * 60) / 1440;
        if (Number.isInteger(days)) {
          return (ALL_DAY_ALERTS as (number | null)[]).includes(days)
            ? t(allDayAlertLabelKey(days as AllDayAlert))
            : t('settings.alerts.allDayOpts.custom', { value: days });
        }
        return alertMinutesLabel(m);
      }
      return (TIMED_ALERTS as (number | null)[]).includes(m)
        ? t(timedAlertLabelKey(m as TimedAlert))
        : alertMinutesLabel(m);
    });
    return labels.join(' · ');
  })();

  return (
    <ViewContainer>
      <SafeAreaView edges={['top']} style={styles.flex}>
        <ScreenHeader
          onBack={() => goBackOrHome(router)}
          right={canEdit ? (
            <View style={styles.headerActions}>
              <IconButton
                testID="event-detail-more"
                glass round size={40}
                onPress={handleMoreActions}
                disabled={duplicateMutation.isPending || deleteMutation.isPending}
                accessibilityLabel={t('event.moreActions')}
              >
                <Ellipsis size={20} color={theme.colors.primary} />
              </IconButton>
              <IconButton testID="event-detail-edit" glass round size={40} onPress={handleEdit} accessibilityLabel={t('event.edit')}>
                <Pencil size={20} color={theme.colors.primary} />
              </IconButton>
            </View>
          ) : undefined}
        />

        <View style={[styles.colorBar, { backgroundColor: event.color }]} />

        <ScrollView style={styles.flex} contentContainerStyle={[styles.content, { paddingBottom: 24 }]}>
          <Stack gap={20}>
            <Stack gap={10}>
              <Typography
                variant="h3"
                style={event.status === 'cancelled' ? styles.cancelledTitle : event.taskCompleted ? styles.doneText : undefined}
              >
                {event.summary}
              </Typography>
              {event.isTask && (
                <Stack direction="horizontal" gap={6} vAlign="center">
                  {event.taskCompleted
                    ? <SquareCheck size={16} color={theme.colors.primary} />
                    : <ListTodo size={16} color={theme.colors.primary} />}
                  <Typography variant="body2" color="secondary" style={{ flex: 1 }}>
                    {event.taskCompleted
                      ? event.taskCompletedAt
                        ? t('task.completedWithDate', { date: dayjs(event.taskCompletedAt).format('lll') })
                        : t('task.completed')
                      : t('task.pending')}
                  </Typography>
                </Stack>
              )}
              {event.isRecurring && (
                <Stack direction="horizontal" gap={6}>
                  <Repeat size={16} color={theme.colors.primary} />
                  <Typography variant="body2" color="secondary" style={{ flex: 1 }}>
                    {recurrenceLabel ?? t('event.recurring')}
                  </Typography>
                </Stack>
              )}
            </Stack>

            <List>
              <Item
                leading={<Icon size={20}><Clock color={theme.colors.textSecondary} /></Icon>}
                title={timeStr}
              />
              {reminderLabel && (
                <Item
                  leading={<Icon size={20}><Bell color={theme.colors.textSecondary} /></Icon>}
                  title={reminderLabel}
                />
              )}
              {calendar && (
                <Item
                  leading={<Icon size={20}><CalendarDays color={calendar.color} /></Icon>}
                  title={calendar.displayName}
                />
              )}
              {event.location && (
                <Item
                  leading={<Icon size={20}><MapPin color={theme.colors.textSecondary} /></Icon>}
                  title={event.location}
                  trailing={
                    <Stack direction="horizontal" gap={4} vAlign="center">
                      {!isVirtual && (
                        <IconButton
                          variant="plain"
                          size={36}
                          onPress={handleOpenMaps}
                          accessibilityLabel={t('event.openInMaps')}
                          testID="event-detail-navigation"
                        >
                          <Navigation size={18} color={theme.colors.textSecondary} />
                        </IconButton>
                      )}
                      <IconButton
                        variant="plain"
                        size={36}
                        onPress={handleCopyLocation}
                      >
                        {copied
                          ? <Check size={18} color={theme.colors.primary} />
                          : <Copy size={18} color={theme.colors.textSecondary} />}
                      </IconButton>
                    </Stack>
                  }
                />
              )}
              {event.status && event.status !== 'confirmed' && (
                <Item
                  leading={
                    <Icon size={20}>
                      {event.status === 'cancelled'
                        ? <Ban color={theme.colors.textSecondary} />
                        : <Info color={theme.colors.textSecondary} />}
                    </Icon>
                  }
                  title={t('event.status')}
                  description={event.status === 'cancelled'
                    ? t('event.statusCancelled')
                    : t('event.statusTentative')}
                />
              )}
              {event.transp === 'transparent' && (
                <Item
                  leading={<Icon size={20}><EyeOff color={theme.colors.textSecondary} /></Icon>}
                  title={t('event.availability')}
                  description={t('event.availabilityFree')}
                />
              )}
            </List>

            {coordinates && !isVirtual && (
              <EventMapPreview
                location={event.location!}
                coordinates={coordinates}
                onPress={() => setMapVisible(true)}
              />
            )}

            {coordinates && (
              <EventMapSheet
                visible={mapVisible}
                onClose={() => setMapVisible(false)}
                location={event.location!}
                coordinates={coordinates}
              />
            )}

            <DavFilePicker
              visible={davPickerOpen && !!activeAccount?.davUserId}
              account={activeAccount}
              onClose={() => setDavPickerOpen(false)}
              onSelect={(entry) => {
                setDavPickerOpen(false);
                if (!activeAccount) return;
                void attachments.addRemote({
                  uri: fileDavUrl(activeAccount, entry.path),
                  filename: entry.name,
                  fmttype: entry.mime,
                  size: entry.size,
                  fileId: entry.fileId,
                });
              }}
            />

            {event.talkUrl && (
              <Button
                testID="event-detail-join"
                variant="primary"
                title={t('event.joinTalkRoom')}
                icon={<Video size={18} color="#fff" />}
                onPress={() => openTalkRoom(event.talkUrl!, talkOpenMode)}
                onLongPress={() => promptTalkRoomOpen(event.talkUrl!)}
              />
            )}

            {event.description && (
              <Stack gap={8}>
                <SectionHeader title={t('event.description')} />
                <Stack card padding={16}>
                  <Typography variant="body2" color="secondary" selectable>
                    {descriptionParts.map((part, i) => part.url ? (
                      <Text
                        key={i}
                        accessibilityRole="link"
                        style={[styles.link, { color: theme.colors.primary }]}
                        onPress={() => Linking.openURL(part.url!).catch(() => {})}
                      >
                        {part.text}
                      </Text>
                    ) : part.text)}
                  </Typography>
                </Stack>
              </Stack>
            )}

            {event.attendees.length > 0 && (
              <Stack gap={8}>
                <SectionHeader title={t('event.attendees')} />
                <List>
                  {event.attendees
                    .filter((a, i, arr) => arr.findIndex((b) => (b.email ?? '').toLowerCase() === (a.email ?? '').toLowerCase()) === i)
                    .map((att, i) => (
                      <Item
                        key={att.email || `attendee-${i}`}
                        leading={<Avatar name={att.displayName ?? att.email} size={36} />}
                        title={att.displayName ?? att.email}
                        description={att.displayName ? att.email : undefined}
                      />
                    ))}
                </List>
              </Stack>
            )}

            {(!!event.attachments?.length || (canEdit && attachments.ready)) && (
              <Stack gap={8}>
                <SectionHeader
                  title={t('event.attachments')}
                  trailing={
                    canEdit && attachments.ready ? (
                      <IconButton
                        variant="plain"
                        size={36}
                        onPress={() => void handleAddAttachment()}
                        disabled={attachments.isPending}
                        accessibilityLabel={t('event.addAttachment')}
                      >
                        {attachments.isPending
                          ? <Spinner size={18} />
                          : <Plus size={18} color={theme.colors.textSecondary} />}
                      </IconButton>
                    ) : undefined
                  }
                />
                {!!event.attachments?.length && (
                  <List>
                    {event.attachments.map((att, i) => {
                      const AttachIcon = attachmentIcon(att);
                      const subtitle = [att.fmttype, formatBytes(att.size)]
                        .filter(Boolean)
                        .join(' · ');
                      return (
                        <Item
                          key={att.uri ?? `${att.filename ?? 'attachment'}-${i}`}
                          leading={
                            <Icon size={20}>
                              <AttachIcon color={theme.colors.textSecondary} />
                            </Icon>
                          }
                          title={attachmentDisplayName(att)}
                          description={subtitle || undefined}
                          onPress={
                            isOpenableAttachment(att)
                              ? () => openAttachment(att, activeAccount, event.href)
                              : undefined
                          }
                          trailing={
                            canEdit && attachments.ready ? (
                              <IconButton
                                variant="plain"
                                size={36}
                                onPress={() => handleRemoveAttachment(att)}
                                disabled={attachments.isPending}
                                accessibilityLabel={t('event.attachmentRemove')}
                              >
                                <Trash2 size={18} color={theme.colors.danger} />
                              </IconButton>
                            ) : undefined
                          }
                        />
                      );
                    })}
                  </List>
                )}
              </Stack>
            )}

          </Stack>
        </ScrollView>

        {canEdit && (
          <Stack
            gap={8}
            padding={[20, 12]}
            style={[styles.footer, { paddingBottom: insets.bottom + 12, borderTopColor: theme.colors.border }]}
          >
            <Button
              testID="event-detail-delete"
              variant="ghost" color="danger"
              title={t('event.deleteEvent')}
              icon={<Trash2 size={18} color={theme.colors.danger} />}
              loading={deleteMutation.isPending}
              disabled={deleteMutation.isPending || duplicateMutation.isPending}
              onPress={handleDelete}
            />
          </Stack>
        )}

        {canToggleTask && event.isTask && (
          <Stack
            padding={[20, 12]}
            style={[styles.footer, { paddingBottom: insets.bottom + 12, borderTopColor: theme.colors.border }]}
          >
            <Button
              variant="primary"
              title={event.taskCompleted ? t('task.markNotCompleted') : t('task.markCompleted')}
              icon={event.taskCompleted
                ? <ListTodo size={18} color="#fff" />
                : <Check size={18} color="#fff" />}
              loading={toggleTaskMutation.isPending}
              disabled={toggleTaskMutation.isPending}
              onPress={() => toggleTaskMutation.mutateAsync(event)}
            />
          </Stack>
        )}
      </SafeAreaView>
    </ViewContainer>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  colorBar: { height: 6 },
  content: { padding: 20 },
  footer: { borderTopWidth: StyleSheet.hairlineWidth },
  headerActions: { flexDirection: 'row', gap: 8 },
  link: { textDecorationLine: 'underline' },
  cancelledTitle: { textDecorationLine: 'line-through', opacity: 0.5 },
  doneText: { textDecorationLine: 'line-through' },
});
