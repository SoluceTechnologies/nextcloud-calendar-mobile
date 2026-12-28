import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from 'expo-router';
import { Video } from 'lucide-react-native';

import { useAccountStore } from '@/stores/accountStore';
import type { TalkRoomType } from '@/types';
import { Chip, Toggle, Typography } from '@/ui/components';

import { FormRow } from './FormRow';

const ROOM_TYPES: { type: TalkRoomType; labelKey: string }[] = [
  { type: 'private', labelKey: 'event.talkInviteOnly' },
  { type: 'public', labelKey: 'event.talkPublicLink' },
];

interface Props {
  value: boolean;
  onChange: (value: boolean) => void;
  roomType: TalkRoomType;
  onRoomTypeChange: (type: TalkRoomType) => void;
}

export function useTalkEnabled(): boolean {
  return useAccountStore((state) => state.capabilities.talkEnabled);
}

export const TalkToggle = memo(function TalkToggle({ value, onChange, roomType, onRoomTypeChange }: Props) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const label = t('event.talkCreateRoom');

  return (
    <FormRow
      icon={<Video />}
      label={label}
      value={value ? t('event.talkRoomHint') : undefined}
      expanded={value}
      trailing={<Toggle testID="event-form-talk" accessibilityLabel={label} value={value} onValueChange={onChange} />}
    >
      <View style={styles.types}>
        {ROOM_TYPES.map(({ type, labelKey }) => (
          <Chip key={type} rounded active={roomType === type} onPress={() => onRoomTypeChange(type)}>{t(labelKey)}</Chip>
        ))}
      </View>
      <Typography variant="caption" color={colors.textSecondary}>
        {t(roomType === 'public' ? 'event.talkAnyoneWithLink' : 'event.talkOnlyInvited')}
      </Typography>
    </FormRow>
  );
});

const styles = StyleSheet.create({
  types: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
