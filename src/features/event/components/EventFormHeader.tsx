import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';
import { useTheme } from 'expo-router';
import { Check, X } from 'lucide-react-native';

import { IconButton, ScreenHeader, Spinner, Typography } from '@/ui/components';

interface Props {
  subtitle?: string;
  saveLabel: string;
  saving: boolean;
  onClose: () => void;
  onSave: () => void;
}

export function EventFormHeader({ subtitle, saveLabel, saving, onClose, onSave }: Props) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  return (
    <>
      <ScreenHeader
        left={
          <IconButton testID="event-form-close" glass round size={44} onPress={onClose} accessibilityRole="button" accessibilityLabel={t('common.close')}>
            <X size={22} color={colors.text} />
          </IconButton>
        }
        right={
          <IconButton
            testID="event-form-save"
            variant="filled"
            round
            size={44}
            onPress={saving ? undefined : onSave}
            accessibilityRole="button"
            accessibilityLabel={saving ? t('event.saving') : saveLabel}
            accessibilityState={{ busy: saving }}
          >
            {saving ? <Spinner color="light" /> : <Check size={24} strokeWidth={2.5} color={colors.primaryText} />}
          </IconButton>
        }
      />
      {subtitle ? <Typography variant="caption" color={colors.textSecondary} style={styles.subtitle}>{subtitle}</Typography> : null}
    </>
  );
}

const styles = StyleSheet.create({
  subtitle: { paddingHorizontal: 20, paddingBottom: 4 },
});
