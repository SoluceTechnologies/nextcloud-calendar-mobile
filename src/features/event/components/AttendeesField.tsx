import { memo } from 'react';
import { View, StyleSheet, ScrollView } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from 'expo-router';
import { Plus, Users, X } from 'lucide-react-native';
import { ContactAvatar } from './ContactAvatar';
import { useContactSuggestions } from '@/features/event/hooks/useContactSuggestions';
import { dedupeAttendees } from '@/utils/attendees';
import { Avatar, IconButton, Item, List, Spinner } from '@/ui/components';
import type { Account, Attendee } from '@/types';

import { FormTextRow } from './FormRow';

interface Props {
  attendees: Attendee[];
  onChange: (attendees: Attendee[]) => void;
  account?: Pick<Account, 'id' | 'baseUrl' | 'username' | 'appPassword'> | null;
  pendingEmail: string;
  onPendingEmailChange: (email: string) => void;
  onInputFocus?: () => void;
}

export function pendingAttendee(text: string): Attendee | null {
  const email = text.trim();
  return /^[^\s@]+@[^\s@]+$/.test(email) ? { email } : null;
}

export const AttendeesField = memo(function AttendeesField({
  attendees, onChange, account, pendingEmail, onPendingEmailChange, onInputFocus,
}: Props) {
  const theme = useTheme();
  const { t } = useTranslation();

  const { suggestions, loading: contactsLoading } = useContactSuggestions({
    account: account ?? null,
    query: pendingEmail,
  });

  function addAttendee(attendee: Attendee | null = pendingAttendee(pendingEmail)) {
    if (!attendee?.email) return;
    onChange(dedupeAttendees([...attendees, attendee]));
    onPendingEmailChange('');
  }

  function removeAttendee(email: string) {
    onChange(attendees.filter((a) => a.email !== email));
  }

  return (
    <View>
      <View style={styles.inputRow}>
        <View style={styles.grow}>
          <FormTextRow
            testID="event-form-attendee-input"
            icon={<Users />}
            label={t('event.attendees')}
            placeholder={`${t('event.attendees')} (${t('event.attendeePlaceholder')})`}
            value={pendingEmail}
            onChangeText={onPendingEmailChange}
            autoCapitalize="none"
            keyboardType="email-address"
            autoCorrect={false}
            spellCheck={false}
            autoComplete="email"
            textContentType="emailAddress"
            returnKeyType="done"
            submitBehavior="submit"
            onSubmitEditing={() => addAttendee()}
            onFocus={onInputFocus}
          />
        </View>
        <View style={styles.add}>
          <IconButton
            testID="event-form-attendee-add"
            variant="plain"
            size={44}
            disabled={!pendingAttendee(pendingEmail)}
            onPress={() => addAttendee()}
            accessibilityRole="button"
            accessibilityLabel={t('event.add')}
          >
            <Plus size={22} color={theme.colors.primary} />
          </IconButton>
        </View>
      </View>

      {contactsLoading && <View style={styles.loading}><Spinner size="small" color="secondary" /></View>}

      {!contactsLoading && suggestions.length > 0 && (
        <ScrollView style={styles.suggestions} nestedScrollEnabled keyboardShouldPersistTaps="handled" keyboardDismissMode="none">
          <List radius={12} style={{ backgroundColor: theme.colors.background }}>
            {suggestions.map((contact) => (
              <Item
                key={contact.id}
                title={contact.displayName}
                description={contact.email}
                leading={<ContactAvatar account={account ?? null} contact={contact} size={32} />}
                onPress={() => addAttendee({ email: contact.email, displayName: contact.displayName })}
              />
            ))}
          </List>
        </ScrollView>
      )}

      {attendees.map(({ email, displayName }) => (
        <Item
          key={email}
          leading={<Avatar name={displayName ?? email} size={32} />}
          title={displayName ?? email}
          description={displayName ? email : undefined}
          trailing={
            <IconButton
              variant="plain"
              size={44}
              onPress={() => removeAttendee(email)}
              accessibilityRole="button"
              accessibilityLabel={`${t('common.remove')} ${displayName ?? email}`}
            >
              <X size={18} color={theme.colors.textSecondary} />
            </IconButton>
          }
        />
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  grow: { flex: 1 },
  inputRow: { flexDirection: 'row', alignItems: 'center' },
  add: { paddingRight: 6 },
  loading: { paddingVertical: 8, alignItems: 'center' },
  suggestions: { maxHeight: 220, marginHorizontal: 12, marginBottom: 12 },
});
